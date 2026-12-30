package patterns

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"
)

func Example_tree() {
	server, stop := context.WithCancel(context.Background())
	bram, cancelBram := context.WithCancel(server)
	selma, cancelSelma := context.WithCancel(server)
	defer cancelSelma()

	cancelBram()
	fmt.Println(bram.Err(), selma.Err(), server.Err())
	stop()
	fmt.Println(selma.Err())
	// Output:
	// context canceled <nil> <nil>
	// context canceled
}

func Example_deadline() {
	outer, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	inner, cancelInner := context.WithTimeout(outer, 10*time.Second)
	defer cancelInner()

	deadline, _ := inner.Deadline()
	fmt.Println(time.Until(deadline) > 2*time.Second)
	// Output: false
}

func Example_cause() {
	tooSlow := fmt.Errorf("archive took over 40ms: %w", context.DeadlineExceeded)
	ctx, cancel := context.WithTimeoutCause(
		context.Background(), 40*time.Millisecond, tooSlow)
	defer cancel()

	<-ctx.Done()
	fmt.Println(ctx.Err())
	fmt.Println(context.Cause(ctx))
	// Output:
	// context deadline exceeded
	// archive took over 40ms: context deadline exceeded
}

func Example_withoutCancel() {
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	ctx = WithRequestID(ctx, "r-81")
	cancel()

	free := context.WithoutCancel(ctx)
	_, limited := free.Deadline()
	fmt.Println(ctx.Err())
	fmt.Println(free.Err(), limited, RequestID(free))
	// Output:
	// context canceled
	// <nil> false r-81
}

func ExampleRequestID() {
	ctx := WithRequestID(context.Background(), "r-81")
	fmt.Printf("%q %q\n", RequestID(ctx), RequestID(context.Background()))
	// Output: "r-81" ""
}

func TestReadLabel(t *testing.T) {
	counter, scanner := net.Pipe()
	defer scanner.Close()
	labels := bufio.NewReader(counter)
	go io.WriteString(scanner, "1048211\n1048212\n") // two quick scans
	for _, want := range []string{"1048211\n", "1048212\n"} {
		got, err := ReadLabel(t.Context(), counter, labels)
		if got != want || err != nil {
			t.Errorf("got %q, %v, want %q", got, err, want)
		}
	}
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Millisecond)
	defer cancel()
	_, err := ReadLabel(ctx, counter, labels)
	if err != context.DeadlineExceeded {
		t.Errorf("got %v", err)
	}
}

// serve starts a server that speaks only HTTP/1.1 or HTTP/2.
func serve(t *testing.T, http2 bool, h http.HandlerFunc) *httptest.Server {
	t.Helper()
	server := httptest.NewUnstartedServer(h)
	server.EnableHTTP2 = http2
	server.StartTLS()
	t.Cleanup(server.Close)
	return server
}

// TestClientReturnsTheCause checks what the HTTP client says when a context
// with a cause runs out. Over HTTP/1 it is the cause, over HTTP/2 it isn't.
func TestClientReturnsTheCause(t *testing.T) {
	plain := errors.New("too slow")
	wrapped := fmt.Errorf("too slow: %w", context.DeadlineExceeded)
	for _, tt := range []struct {
		http2                    bool
		cause                    error
		isCause, isLate, timeout bool
	}{
		{false, plain, true, false, false},
		{false, wrapped, true, true, false},
		{true, plain, false, true, true},
		{true, wrapped, false, true, true},
	} {
		block := make(chan struct{})
		server := serve(t, tt.http2,
			func(http.ResponseWriter, *http.Request) { <-block })
		ctx, cancel := context.WithTimeoutCause(
			t.Context(), 200*time.Millisecond, tt.cause)
		req, err := http.NewRequestWithContext(ctx, "GET", server.URL, nil)
		if err != nil {
			t.Fatal(err)
		}
		_, err = server.Client().Do(req)
		cancel()
		close(block)
		netErr, ok := errors.AsType[net.Error](err)
		isCause := errors.Is(err, tt.cause)
		isLate := errors.Is(err, context.DeadlineExceeded)
		timeout := ok && netErr.Timeout()
		if isCause != tt.isCause || isLate != tt.isLate || timeout != tt.timeout {
			t.Errorf("HTTP/2 %t, cause %q: got %v, which is the cause: %t, "+
				"DeadlineExceeded: %t, a timeout: %t",
				tt.http2, tt.cause, err, isCause, isLate, timeout)
		}
	}
}

// TestUnreadBody checks that over HTTP/1 a handler hears about a customer who
// left only after it has read the body of the request.
func TestUnreadBody(t *testing.T) {
	for _, tt := range []struct{ http2, read, want bool }{
		{false, true, true},
		{false, false, false},
		{true, true, true},
		{true, false, true},
	} {
		heard := make(chan bool, 1)
		started := make(chan struct{})
		server := serve(t, tt.http2,
			func(w http.ResponseWriter, r *http.Request) {
				if tt.read {
					io.Copy(io.Discard, r.Body)
				}
				close(started)
				select {
				case <-r.Context().Done():
					heard <- true
				case <-time.After(500 * time.Millisecond):
					heard <- false
				}
			})
		ctx, cancel := context.WithCancel(t.Context())
		req, err := http.NewRequestWithContext(
			ctx, "POST", server.URL, strings.NewReader("hello"))
		if err != nil {
			t.Fatal(err)
		}
		go func() {
			<-started
			cancel()
		}()
		if resp, err := server.Client().Do(req); err == nil {
			resp.Body.Close()
		}
		if got := <-heard; got != tt.want {
			t.Errorf("HTTP/2 %t, body read %t: heard that the client left: %t",
				tt.http2, tt.read, got)
		}
	}
}

func TestDeliveredWithoutTheCourier(t *testing.T) {
	arrived := make(chan struct{})
	stored := make(chan error, 1)
	mux := http.NewServeMux()
	mux.Handle("POST /orders/{id}/delivered", Delivered(
		func(ctx context.Context, order string) error {
			close(arrived)
			select {
			case <-time.After(100 * time.Millisecond):
				stored <- nil
			case <-ctx.Done():
				stored <- ctx.Err()
			}
			return nil
		}))
	server := httptest.NewServer(mux)
	defer server.Close()

	ctx, cancel := context.WithCancel(t.Context())
	go func() {
		<-arrived
		cancel()
	}()
	req, err := http.NewRequestWithContext(
		ctx, "POST", server.URL+"/orders/1048377/delivered", nil)
	if err != nil {
		t.Fatal(err)
	}
	if resp, err := http.DefaultClient.Do(req); err == nil {
		resp.Body.Close()
		t.Error("the courier should have left")
	}
	if err := <-stored; err != nil {
		t.Errorf("not stored: %v", err)
	}
}

func TestStatus(t *testing.T) {
	gone, leave := context.WithCancel(t.Context())
	leave()
	late := fmt.Errorf("recap: %w", context.DeadlineExceeded)
	for _, tt := range []struct {
		ctx  context.Context
		err  error
		want int
	}{
		{t.Context(), nil, 200},
		{gone, context.Canceled, 499},
		{t.Context(), late, 504},
		// The customer left, but that isn't what went wrong.
		{gone, errors.New("recap: March: file is damaged"), 500},
		// Canceled, but the customer is still there: that's our own bug.
		{t.Context(), context.Canceled, 500},
	} {
		r := httptest.NewRequestWithContext(tt.ctx, "GET", "/", nil)
		if got := Status(r, tt.err); got != tt.want {
			t.Errorf("Status(%v) = %d, want %d", tt.err, got, tt.want)
		}
	}
}

func TestEvery(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		ctx, cancel := context.WithTimeout(t.Context(), 155*time.Second)
		defer cancel()
		start := time.Now()
		var at []time.Duration
		Every(ctx, 30*time.Second, func(context.Context) {
			at = append(at, time.Since(start))
			if len(at) == 2 {
				time.Sleep(70 * time.Second)
			}
		})
		if got, want := fmt.Sprint(at), "[0s 30s 1m40s 2m0s 2m30s]"; got != want {
			t.Errorf("ran at %s, want %s", got, want)
		}
	})
}

func TestArchiveLimit(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		running, most := make(chan int, 1), 0
		running <- 0
		a := NewArchive(func(context.Context, int, time.Month) (int, error) {
			n := <-running + 1
			most = max(most, n)
			running <- n
			time.Sleep(3300 * time.Millisecond)
			running <- <-running - 1
			return 1, nil
		})
		ctx, cancel := context.WithTimeout(t.Context(), 8*time.Second)
		defer cancel()
		errs := make(chan error)
		for i := range 36 {
			go func() {
				_, err := a.Month(ctx, i, time.January)
				errs <- err
			}()
		}
		var failed []error
		for range 36 {
			if err := <-errs; err != nil {
				failed = append(failed, err)
			}
		}
		// Three rounds of eight start before the deadline.
		all := !slices.ContainsFunc(failed, func(err error) bool {
			return !errors.Is(err, context.DeadlineExceeded)
		})
		if most != 8 || len(failed) != 12 || !all {
			t.Errorf("at most %d at once, failed: %v", most, failed)
		}
	})
}

func TestTimerChannelsAreUnbuffered(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		timer := time.NewTimer(time.Second)
		time.Sleep(2 * time.Second) // it has expired, and nobody received
		timer.Reset(time.Minute)
		start := time.Now()
		<-timer.C
		if got := time.Since(start); got != time.Minute {
			t.Errorf("fired after %v, want a minute", got)
		}
	})
}

func BenchmarkErr(b *testing.B) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Hour)
	defer cancel()
	b.Run("Err", func(b *testing.B) {
		for b.Loop() {
			if ctx.Err() != nil {
				b.Fatal()
			}
		}
	})
	deep := WithRequestID(WithRequestID(WithRequestID(ctx, "a"), "b"), "c")
	b.Run("Err, three values deeper", func(b *testing.B) {
		for b.Loop() {
			if deep.Err() != nil {
				b.Fatal()
			}
		}
	})
	b.Run("select on Done", func(b *testing.B) {
		for b.Loop() {
			select {
			case <-ctx.Done():
				b.Fatal()
			default:
			}
		}
	})
}
