package solutions

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"example.com/lessons/idioms/before/bank"
	"example.com/lessons/idioms/fakebank"
)

func ExampleRules() {
	fmt.Println(Rules{}.freeWait())
	fmt.Println(Rules{FreeWait: new(time.Duration(0))}.freeWait())
	// Output:
	// 10m0s
	// 0s
}

func TestPayAll(t *testing.T) {
	ps := []payment{{"212", "1.00 EUR"}, {"213", "2.00 EUR"}, {"214", "3.00 EUR"}}
	err := payAll(t.Context(), ps, func(_ context.Context, p payment) error {
		if p.to == "213" {
			return errors.New("pay 213: no")
		}
		return nil
	})
	if err == nil || err.Error() != "pay 213: no" {
		t.Errorf("got %v", err)
	}
}

type roundTripperFunc func(*http.Request) (*http.Response, error)

func (f roundTripperFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestTagged(t *testing.T) {
	var got string
	next := roundTripperFunc(func(r *http.Request) (*http.Response, error) {
		got = r.Header.Get("X-Request-Id")
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(""))}, nil
	})
	req, err := http.NewRequestWithContext(t.Context(), "GET", "http://bank/", nil)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := tagged{next, func() string { return "r1" }}.RoundTrip(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if got != "r1" || len(req.Header) != 0 {
		t.Errorf("sent %q, request has %v", got, req.Header)
	}
}

// Exercise 5: 312 payments while the bank is down.
func TestNesting(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		b := &fakebank.Bank{Status: http.StatusServiceUnavailable}
		server := httptest.NewTestServer(t, b)
		try := func() error {
			resp, err := server.Client().Post("http://bank/", "", nil)
			if err != nil {
				return err
			}
			resp.Body.Close()
			return errors.New(resp.Status)
		}
		retry := func(f func() error) (err error) {
			for range 3 {
				if err = f(); err == nil {
					return nil
				}
			}
			return err
		}
		outside := bank.NewBreaker(5, time.Minute)
		for range 312 {
			outside.Do(func() error { return retry(try) })
		}
		first := b.Requests()
		inside := bank.NewBreaker(5, time.Minute)
		for range 312 {
			retry(func() error { return inside.Do(try) })
		}
		t.Logf("breaker outside: %d requests, inside: %d", first, b.Requests()-first)
		if first != 15 || b.Requests()-first != 5 {
			t.Error("the solution says otherwise")
		}
	})
}

func TestAtLeast(t *testing.T) {
	for value, want := range map[string]struct {
		wait time.Duration
		ok   bool
	}{
		"": {0, true}, "2": {2 * time.Second, true}, "-1": {0, true},
		"soon": {0, true}, "999999999999": {0, false}, "86400": {0, false},
		"30": {30 * time.Second, true}, "Mon, 04 Jan 2027 09:00:00 GMT": {0, true},
	} {
		wait, ok := atLeast(http.Header{"Retry-After": {value}})
		if wait != want.wait || ok != want.ok {
			t.Errorf("%q: %v %v, want %v %v", value, wait, ok, want.wait, want.ok)
		}
	}
}

type breaker interface{ Do(func() error) error }

// lateFailure reports whether a call that began before the breaker opened, and
// fails after it closed again, opens it once more.
func lateFailure(b breaker) (opened bool) {
	no := errors.New("no")
	fail := func() error { return no }
	for range 4 {
		b.Do(fail)
	}
	late := make(chan struct{})
	done := make(chan struct{})
	for range 5 {
		go func() {
			b.Do(func() error { <-late; return no })
			done <- struct{}{}
		}()
	}
	synctest.Wait()
	b.Do(fail)
	time.Sleep(2 * time.Minute)
	b.Do(func() error { return nil }) // closes it
	close(late)
	for range 5 {
		<-done
	}
	return b.Do(func() error { return nil }) != nil
}

// stuck reports whether a panic during the trial call blocks the breaker.
func stuck(b breaker) bool {
	for range 5 {
		b.Do(func() error { return errors.New("no") })
	}
	time.Sleep(2 * time.Minute)
	func() {
		defer func() { recover() }()
		b.Do(func() error { panic("oops") })
	}()
	time.Sleep(time.Hour)
	return b.Do(func() error { return nil }) != nil
}

func TestBreakers(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		if !lateFailure(bank.NewBreaker(5, time.Minute)) || !stuck(bank.NewBreaker(5, time.Minute)) {
			t.Error("the first version should have both faults")
		}
		if lateFailure(NewBreaker(5, time.Minute)) || stuck(NewBreaker(5, time.Minute)) {
			t.Error("the repaired version still has a fault")
		}
	})
}

func TestShed(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h := Shed(3, 1, func(r *http.Request) bool { return r.Method == "POST" },
			http.HandlerFunc(func(http.ResponseWriter, *http.Request) { time.Sleep(time.Second) }))
		ask := func(method string) int {
			w := httptest.NewRecorder()
			h.ServeHTTP(w, httptest.NewRequestWithContext(t.Context(), method, "/", nil))
			return w.Code
		}
		for range 2 {
			go ask("GET")
		}
		synctest.Wait()
		if got := ask("GET"); got != 503 {
			t.Errorf("third GET: %d", got)
		}
		if got := ask("POST"); got != 200 {
			t.Errorf("POST: %d", got)
		}
	})
}
