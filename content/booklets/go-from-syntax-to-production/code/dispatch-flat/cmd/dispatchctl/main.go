// Command dispatchctl is what support and operations type to talk to dispatchd.
package main

import (
	"context"
	"net/http"
	"os"
	"os/signal"
	"time"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	client := &http.Client{Timeout: 30 * time.Second}
	os.Exit(run(ctx, os.Args[1:], os.Stdout, os.Stderr, os.Getenv, client))
}
