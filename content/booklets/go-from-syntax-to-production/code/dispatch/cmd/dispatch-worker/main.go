// Command dispatch-worker expires offers, offers waiting orders and pays the
// week that ended.
package main

import (
	"context"
	"fmt"
	"io"
	"os"
	"os/signal"
	"syscall"

	"example.com/dispatch/internal/app"
	"example.com/dispatch/internal/config"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := run(ctx, os.Getenv, os.Stderr, os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, "dispatch-worker:", err)
		os.Exit(1)
	}
}

func run(ctx context.Context, getenv func(string) string, logs, out io.Writer) error {
	cfg, err := config.Load(getenv)
	if err != nil {
		return fmt.Errorf("configuration: %w", err)
	}
	return app.Run(ctx, cfg, logs, out, func(ctx context.Context, a *app.App) error {
		a.Work(ctx)
		return nil
	})
}
