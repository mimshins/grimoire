// Command dispatchd serves the Dispatch API.
package main

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"example.com/dispatch/internal/config"
	"example.com/dispatch/internal/dispatch"
	"example.com/dispatch/internal/telemetry"
	"go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp"
)

// shutdownTimeout is how long requests in flight get to finish.
const shutdownTimeout = 10 * time.Second

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := run(ctx, os.Getenv, os.Stderr, os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, "dispatchd:", err)
		os.Exit(1)
	}
}

func run(ctx context.Context, getenv func(string) string, logs, out io.Writer) (err error) {
	cfg, err := config.Load(getenv)
	if err != nil {
		return fmt.Errorf("configuration: %w", err)
	}
	tel, err := telemetry.New(cfg.Telemetry, logs, out)
	if err != nil {
		return err
	}
	defer tel.Shutdown(context.WithoutCancel(ctx))
	tel.Logger.InfoContext(ctx, "starting", "config", cfg)

	db, err := dispatch.Open(ctx, string(cfg.DatabaseURL), cfg.DBMaxConns)
	if err != nil {
		return err
	}
	defer db.Close()
	if err := dispatch.Migrate(ctx, db); err != nil {
		return err
	}

	stopping, stopStreams := context.WithCancel(context.Background())
	defer stopStreams()
	api := &dispatch.API{
		Store: dispatch.NewStore(db, cfg.Clock(), dispatch.Rules{
			OfferCouriers: cfg.OfferCouriers,
			OfferTTL:      cfg.OfferTTL,
		}),
		Logger:         tel.Logger,
		PublicURL:      cfg.PublicURL,
		RequestTimeout: cfg.RequestTimeout,
		Poll:           cfg.Poll,
		Heartbeat:      cfg.Heartbeat,
		Stopping:       stopping,
	}
	server := &http.Server{
		Handler: otelhttp.NewHandler(api.Handler(), "dispatchd",
			otelhttp.WithTracerProvider(tel.Tracer),
			otelhttp.WithMeterProvider(tel.Meter)),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      15 * time.Second,
		IdleTimeout:       time.Minute,
		ErrorLog:          slog.NewLogLogger(tel.Logger.Handler(), slog.LevelError),
	}
	server.RegisterOnShutdown(stopStreams)
	return serve(ctx, server, cfg.Addr, tel.Logger)
}

// serve runs server until ctx ends, then lets requests in flight finish.
func serve(ctx context.Context, server *http.Server, addr string, logger *slog.Logger) error {
	listener, err := (&net.ListenConfig{}).Listen(ctx, "tcp", addr)
	if err != nil {
		return fmt.Errorf("listen: %w", err)
	}
	logger.InfoContext(ctx, "listening", "addr", listener.Addr().String())
	failed := make(chan error, 1)
	go func() { failed <- server.Serve(listener) }()
	select {
	case err := <-failed:
		return fmt.Errorf("serve: %w", err)
	case <-ctx.Done():
	}
	logger.InfoContext(ctx, "shutting down")
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), shutdownTimeout)
	defer cancel()
	if err := server.Shutdown(ctx); err != nil {
		return fmt.Errorf("shutdown: %w", err)
	}
	return nil
}
