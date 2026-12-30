package dispatch

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"go.opentelemetry.io/otel/trace"
)

// Worker does what nobody asks for: it expires offers, offers waiting orders,
// and pays the week that just ended.
type Worker struct {
	Store  *Store
	Logger *slog.Logger
	Tracer trace.Tracer

	paid Week
}

// Run calls Tick every interval until ctx ends. A failed tick is logged and
// the next one tries again.
func (w *Worker) Run(ctx context.Context, interval time.Duration) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		if err := w.Tick(ctx); err != nil && ctx.Err() == nil {
			w.Logger.ErrorContext(ctx, "tick", "error", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

// Tick does one round of work.
func (w *Worker) Tick(ctx context.Context) error {
	ctx, span := w.Tracer.Start(ctx, "tick")
	defer span.End()

	expired, err := w.Store.ExpireOffers(ctx)
	if err != nil {
		return err
	}
	if expired > 0 {
		w.Logger.InfoContext(ctx, "offers expired", "count", expired)
	}
	return errors.Join(w.offerWaiting(ctx), w.payLastWeek(ctx))
}

func (w *Worker) offerWaiting(ctx context.Context) error {
	orders, err := w.Store.Unoffered(ctx)
	if err != nil {
		return err
	}
	var errs []error
	for _, id := range orders {
		offers, err := w.Store.SendOffers(ctx, id, false)
		// Somebody else was faster: fine.
		if errors.Is(err, ErrAlreadyOffered) || errors.Is(err, ErrNotReady) {
			continue
		}
		if err != nil {
			errs = append(errs, err)
			continue
		}
		if len(offers) > 0 {
			w.Logger.InfoContext(ctx, "offers sent", "order_id", id, "count", len(offers))
		}
	}
	return errors.Join(errs...)
}

func (w *Worker) payLastWeek(ctx context.Context) error {
	week := PreviousWeek(w.Store.now())
	if week == w.paid {
		return nil
	}
	run, err := w.Store.RunPayouts(ctx, week, false)
	if err != nil {
		return fmt.Errorf("payouts: %w", err)
	}
	w.paid = week
	w.Logger.InfoContext(ctx, "week paid", "week", run.Week, "created", run.Created)
	return nil
}
