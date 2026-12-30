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

	"example.com/dispatch/internal/config"
	"example.com/dispatch/internal/dispatch"
	"example.com/dispatch/internal/telemetry"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := run(ctx, os.Getenv, os.Stderr, os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, "dispatch-worker:", err)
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

	worker := &dispatch.Worker{
		Store: dispatch.NewStore(db, cfg.Clock(), dispatch.Rules{
			OfferCouriers: cfg.OfferCouriers,
			OfferTTL:      cfg.OfferTTL,
		}),
		Logger: tel.Logger,
		Tracer: tel.Tracer.Tracer("dispatch-worker"),
	}
	worker.Run(ctx, cfg.Tick)
	return nil
}
