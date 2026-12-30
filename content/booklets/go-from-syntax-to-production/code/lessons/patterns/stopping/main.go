// Command stopping is a small server that finishes its work before it exits.
package main

import (
	"context"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"sync"
	"syscall"
	"time"

	"example.com/lessons/patterns"
)

func main() {
	ctx, stop := signal.NotifyContext(
		context.Background(), os.Interrupt, syscall.SIGTERM)
	context.AfterFunc(ctx, stop) // a second Ctrl-C ends the program at once
	if err := run(ctx, os.Stdout, "localhost:8111"); err != nil {
		log.Fatal(err)
	}
}

func run(ctx context.Context, out io.Writer, addr string) error {
	logger := log.New(out, "", log.Ltime)
	listener, err := net.Listen("tcp", addr)
	if err != nil {
		return err
	}

	ctx, cancel := context.WithCancel(ctx)
	var jobs sync.WaitGroup
	defer jobs.Wait() // runs after cancel
	defer cancel()
	jobs.Go(func() {
		patterns.Every(ctx, time.Minute, func(context.Context) {
			logger.Print("closing old offers")
		})
	})

	server := &http.Server{
		Handler:           routes(logger),
		ReadHeaderTimeout: 5 * time.Second,
	}
	failed := make(chan error, 1)
	go func() { failed <- server.Serve(listener) }()
	logger.Print("ready")

	select {
	case err := <-failed:
		return fmt.Errorf("serving: %w", err)
	case <-ctx.Done():
	}
	logger.Print("stopping: ", context.Cause(ctx))

	last, cancelLast := context.WithTimeout(
		context.WithoutCancel(ctx), 10*time.Second)
	defer cancelLast()
	if err := server.Shutdown(last); err != nil {
		return fmt.Errorf("stopping the server: %w", err)
	}
	logger.Print("all requests are answered")
	return nil
}

func routes(logger *log.Logger) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("POST /orders/{id}/delivered",
		func(w http.ResponseWriter, r *http.Request) {
			logger.Print(r.PathValue("id"), " arrived")
			select {
			case <-time.After(2 * time.Second): // a slow database
			case <-r.Context().Done():
				logger.Print(r.PathValue("id"), " lost: ", r.Context().Err())
				return
			}
			logger.Print(r.PathValue("id"), " stored")
			fmt.Fprintln(w, "thanks")
		})
	return mux
}
