// Command recap shows what a server does after its customer has left. It runs
// ten times as fast as the archive in the chapter.
package main

import (
	"context"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"time"
)

const perMonth = 330 * time.Millisecond

var bram = [12]int{
	14200, 9800, 11300, 8700, 12100, 7400, 3200, 5100, 10900, 13600, 15200, 6100,
}

func main() {
	if err := run(os.Stdout); err != nil {
		log.Fatal(err)
	}
}

func readMonth(customer int, m time.Month) (int, error) {
	time.Sleep(perMonth)
	return bram[m-1], nil
}

// Recap returns the meters that couriers rode for a customer, by month.
func Recap(customer int) ([]int, error) {
	var meters []int
	for m := time.January; m <= time.December; m++ {
		n, err := readMonth(customer, m)
		if err != nil {
			return nil, fmt.Errorf("recap: %s: %w", m, err)
		}
		meters = append(meters, n)
	}
	return meters, nil
}

func readMonthContext(
	ctx context.Context, customer int, m time.Month,
) (int, error) {
	select {
	case <-time.After(perMonth):
		return bram[m-1], nil
	case <-ctx.Done():
		return 0, ctx.Err()
	}
}

// RecapContext is Recap for callers who may leave.
func RecapContext(ctx context.Context, customer int) ([]int, error) {
	var meters []int
	for m := time.January; m <= time.December; m++ {
		n, err := readMonthContext(ctx, customer, m)
		if err != nil {
			return nil, fmt.Errorf("recap: %s: %w", m, err)
		}
		meters = append(meters, n)
	}
	return meters, nil
}

func run(out io.Writer) error {
	fmt.Fprintln(out, "without a context")
	err := visit(out, func(r *http.Request) ([]int, error) {
		return Recap(7741)
	})
	if err != nil {
		return err
	}
	fmt.Fprintln(out, "with the context of the request")
	return visit(out, func(r *http.Request) ([]int, error) {
		return RecapContext(r.Context(), 7741)
	})
}

// visit serves recap to a customer who closes the app after 0.4 seconds.
func visit(out io.Writer, recap func(*http.Request) ([]int, error)) error {
	start := time.Now()
	logger := log.New(out, "", 0)
	say := func(what string) {
		logger.Printf("%4.1fs  %s", time.Since(start).Seconds(), what)
	}

	finished := make(chan struct{})
	handler := func(w http.ResponseWriter, r *http.Request) {
		defer close(finished)
		meters, err := recap(r)
		if err != nil {
			say("server: " + err.Error())
			return
		}
		say(fmt.Sprintf("server: all %d months are ready", len(meters)))
	}
	listener, err := net.Listen("tcp", "localhost:0")
	if err != nil {
		return err
	}
	server := &http.Server{Handler: http.HandlerFunc(handler)}
	served := make(chan struct{})
	go func() {
		defer close(served)
		server.Serve(listener)
	}()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	time.AfterFunc(400*time.Millisecond, func() {
		say("Bram closes the app")
		cancel()
	})
	url := "http://" + listener.Addr().String()
	req, err := http.NewRequestWithContext(ctx, "GET", url, nil)
	if err != nil {
		return err
	}
	say("Bram opens his recap")
	if resp, err := http.DefaultClient.Do(req); err == nil {
		resp.Body.Close()
	}
	<-finished
	err = server.Close()
	<-served
	return err
}
