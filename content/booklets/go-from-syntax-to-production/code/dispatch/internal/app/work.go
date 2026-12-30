package app

import (
	"context"
	"errors"
	"fmt"
	"time"

	"example.com/dispatch/internal/payouts"
)

// Work does what nobody asks for, every Tick until ctx ends: it expires offers,
// offers waiting orders, and pays the week that just ended. A failed tick is
// logged and the next one tries again.
func (a *App) Work(ctx context.Context) {
	ticker := time.NewTicker(a.deps.Config.Tick)
	defer ticker.Stop()
	var paid payouts.Week
	for {
		if err := a.tick(ctx, &paid); err != nil && ctx.Err() == nil {
			a.deps.Telemetry.Logger.ErrorContext(ctx, "tick", "error", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

// tick does one round of work. paid is the last week this process paid.
func (a *App) tick(ctx context.Context, paid *payouts.Week) error {
	logger := a.deps.Telemetry.Logger
	ctx, span := a.deps.Telemetry.Tracer.Tracer("dispatch-worker").Start(ctx, "tick")
	defer span.End()

	expired, err := a.offers.Expire(ctx)
	if err != nil {
		return fmt.Errorf("expire offers: %w", err)
	}
	if expired > 0 {
		logger.InfoContext(ctx, "offers expired", "count", expired)
	}
	sent, errSend := a.offers.SendWaiting(ctx)
	if sent > 0 {
		logger.InfoContext(ctx, "offers sent", "count", sent)
	}

	week := payouts.PreviousWeek(a.deps.Config.Clock()())
	if week == *paid {
		return errSend
	}
	run, errPay := a.payouts.PayPrevious(ctx)
	if errPay == nil {
		*paid = week
		logger.InfoContext(ctx, "week paid", "week", run.Week.String(), "created", run.Created)
	}
	return errors.Join(errSend, errPay)
}
