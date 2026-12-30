// Command quit is a server with one slow answer. Interrupt it while it works
// and see who gets the answer. With -early, main doesn't wait for Shutdown.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"time"
)

func slow(w http.ResponseWriter, r *http.Request) {
	time.Sleep(3 * time.Second)
	fmt.Fprintln(w, "week paid")
}

// early returns as soon as the server stops accepting, which is at the start of
// Shutdown and not at its end.
func early(ctx context.Context, server *http.Server) error {
	go func() {
		<-ctx.Done()
		server.Shutdown(context.Background())
	}()
	return server.ListenAndServe()
}

func patient(ctx context.Context, server *http.Server) error {
	failed := make(chan error, 1)
	go func() { failed <- server.ListenAndServe() }()
	select {
	case err := <-failed:
		return err
	case <-ctx.Done():
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
	defer cancel()
	return server.Shutdown(ctx)
}

func main() {
	addr := flag.String("addr", "localhost:8080", "`address` to listen on")
	hurry := flag.Bool("early", false, "return before Shutdown has finished")
	flag.Parse()
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()

	server := &http.Server{
		Addr:              *addr,
		Handler:           http.HandlerFunc(slow),
		ReadHeaderTimeout: 5 * time.Second,
	}
	serve := patient
	if *hurry {
		serve = early
	}
	if err := serve(ctx, server); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
	log.Print("stopped")
}
