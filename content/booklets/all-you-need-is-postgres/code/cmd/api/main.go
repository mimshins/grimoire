// Command api serves the HTTP API of chapter 20.
package main

import (
	"context"
	"errors"
	"flag"
	"log"
	"net/http"
	"os/signal"
	"syscall"
	"time"

	"delivery/api"
	"delivery/pg"
)

func main() {
	user := flag.Int64("user", 0, "answer every request as this user, for trying things out")
	flag.Parse()
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	pool, err := pg.Open(ctx)
	if err != nil {
		log.Fatal(err)
	}
	defer pool.Close()

	// The session check of chapter 19 belongs here.
	handler := (&api.Server{DB: pool, User: func(*http.Request) (int64, error) {
		if *user == 0 {
			return 0, api.ErrNoUser
		}
		return *user, nil
	}}).Handler()

	server := &http.Server{Addr: "127.0.0.1:8020", Handler: handler, ReadTimeout: 5 * time.Second}
	done := make(chan error, 1)
	go func() { done <- server.ListenAndServe() }()
	select {
	case err := <-done:
		log.Fatal(err)
	case <-ctx.Done():
	}
	shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := server.Shutdown(shutdown); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Printf("shut down: %v", err)
	}
}
