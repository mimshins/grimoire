package app

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"time"

	accesshttp "example.com/dispatch/internal/access/httpapi"
	offershttp "example.com/dispatch/internal/offers/httpapi"
	payoutshttp "example.com/dispatch/internal/payouts/httpapi"
	"example.com/dispatch/internal/platform/httpx"
	shiftshttp "example.com/dispatch/internal/shifts/httpapi"
	trackinghttp "example.com/dispatch/internal/tracking/httpapi"
	"go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp"
)

// shutdownTimeout is how long requests in flight get to finish.
const shutdownTimeout = 10 * time.Second

// Handler returns every route behind its middleware. When leaving ends, the
// service reports itself not ready and goes on answering. When stopping ends,
// event streams close.
func (a *App) Handler(leaving, stopping context.Context) http.Handler {
	cfg, tel := a.deps.Config, a.deps.Telemetry
	mux := http.NewServeMux()
	router := httpx.Router{
		Mux: mux, Logger: tel.Logger, Timeout: cfg.RequestTimeout, Auth: a.authenticate,
	}
	none := func(error) int { return 0 }

	router.Handle("GET /healthz", none, func(w http.ResponseWriter, _ *http.Request) error {
		w.WriteHeader(http.StatusNoContent)
		return nil
	})
	router.Handle("GET /readyz", none, func(w http.ResponseWriter, r *http.Request) error {
		code := http.StatusNoContent
		if leaving.Err() != nil || a.deps.Ping(r.Context()) != nil {
			code = http.StatusServiceUnavailable
		}
		w.WriteHeader(code)
		return nil
	})
	accesshttp.Register(router, a.access)
	shiftshttp.Register(router, a.shifts)
	offershttp.Register(router, a.offers, cfg.PublicURL)
	trackinghttp.Register(router, a.tracking, stopping)
	payoutshttp.Register(router, a.payouts)

	return otelhttp.NewHandler(httpx.Chain(tel.Logger, mux), "dispatchd",
		otelhttp.WithTracerProvider(tel.Tracer),
		otelhttp.WithMeterProvider(tel.Meter))
}

// Serve listens on the configured address until ctx ends. It then drains: for
// the configured time it answers as before, but /readyz says no, so that a
// proxy sends new requests elsewhere. Last it closes the port and lets requests
// in flight finish.
func (a *App) Serve(ctx context.Context) error {
	// Without it, nobody could bring in an order or run a payout.
	if a.deps.Config.StaffToken == "" {
		return errors.New("DISPATCH_STAFF_TOKEN is required")
	}
	logger := a.deps.Telemetry.Logger
	stopping, stopStreams := context.WithCancel(context.Background())
	defer stopStreams()
	server := &http.Server{
		Handler:           a.Handler(ctx, stopping),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      15 * time.Second,
		IdleTimeout:       time.Minute,
		ErrorLog:          slog.NewLogLogger(logger.Handler(), slog.LevelError),
	}
	// Shutdown waits for handlers, and an event stream never returns by itself.
	server.RegisterOnShutdown(stopStreams)

	listener, err := (&net.ListenConfig{}).Listen(ctx, "tcp", a.deps.Config.Addr)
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

	// A closed port cannot say that it is closing, so say it first.
	logger.InfoContext(ctx, "draining", "for", a.deps.Config.Drain)
	select {
	case err := <-failed:
		return fmt.Errorf("serve: %w", err)
	case <-time.After(a.deps.Config.Drain):
	}

	logger.InfoContext(ctx, "shutting down")
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), shutdownTimeout)
	defer cancel()
	err = server.Shutdown(ctx)
	if served := <-failed; !errors.Is(served, http.ErrServerClosed) {
		err = errors.Join(err, served)
	}
	return err
}
