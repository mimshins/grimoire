package app

import (
	"context"
	"fmt"
	"io"

	accessdb "example.com/dispatch/internal/access/postgres"
	"example.com/dispatch/internal/config"
	offersdb "example.com/dispatch/internal/offers/postgres"
	payoutsdb "example.com/dispatch/internal/payouts/postgres"
	"example.com/dispatch/internal/platform/postgres"
	shiftsdb "example.com/dispatch/internal/shifts/postgres"
	"example.com/dispatch/internal/telemetry"
	trackingdb "example.com/dispatch/internal/tracking/postgres"
)

// Run is the life of a program: it connects to Postgres, migrates it, wires the
// service, calls do, and cleans up. Logs go to logs, telemetry to out.
func Run(
	ctx context.Context, cfg config.Config, logs, out io.Writer,
	do func(context.Context, *App) error,
) (err error) {
	tel, err := telemetry.New(cfg.Telemetry, logs, out)
	if err != nil {
		return err
	}
	defer tel.Shutdown(context.WithoutCancel(ctx))
	tel.Logger.InfoContext(ctx, "starting", "config", cfg)

	db, err := postgres.Open(ctx, string(cfg.DatabaseURL), cfg.DBMaxConns)
	if err != nil {
		return err
	}
	defer db.Close()
	if err := postgres.Migrate(ctx, db); err != nil {
		return fmt.Errorf("migrate: %w", err)
	}
	a, err := Wire(Deps{
		Config: cfg,
		Repositories: Repositories{
			Shifts:   shiftsdb.New(db),
			Offers:   offersdb.New(db),
			Tracking: trackingdb.New(db),
			Payouts:  payoutsdb.New(db),
			Access:   accessdb.New(db),
		},
		Telemetry: tel,
		Ping:      db.Ping,
	})
	if err != nil {
		return err
	}
	return do(ctx, a)
}
