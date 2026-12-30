// Package friday is the alarm for late orders as it was on Friday 27 November,
// with the bug that its tests let through.
package friday

import (
	"context"
	"fmt"
	"time"
)

// Order is food that waits for a courier.
type Order struct {
	ID         int64
	Restaurant string
	ReadyAt    time.Time
}

// Queue lists the orders that have no courier.
type Queue interface {
	Waiting(ctx context.Context) ([]Order, error)
}

//go:generate mockgen -source=friday.go -destination=mocks_test.go -package=friday

// Log remembers when the dispatcher was paged about an order.
type Log interface {
	// Last returns the time of the last page about an order.
	Last(ctx context.Context, orderID int64) (time.Time, error)
	Record(ctx context.Context, orderID int64, at time.Time) error
}

// Pager sends a text to the dispatcher's phone.
type Pager interface {
	Page(ctx context.Context, text string) error
}

const (
	patience = 10 * time.Minute // before the first page
	silence  = 15 * time.Minute // between two pages about one order
)

// Watch looks for late orders. All fields are required.
type Watch struct {
	Queue Queue
	Log   Log
	Pager Pager
	Now   func() time.Time
}

// Check pages the dispatcher about each order that has waited too long, unless
// it did so a moment ago.
func (w *Watch) Check(ctx context.Context) error {
	orders, err := w.Queue.Waiting(ctx)
	if err != nil {
		return fmt.Errorf("list waiting orders: %w", err)
	}
	now := w.Now()
	for _, o := range orders {
		if now.Sub(o.ReadyAt) < patience {
			continue
		}
		last, err := w.Log.Last(ctx, o.ID)
		if err != nil {
			return fmt.Errorf("last page about order %d: %w", o.ID, err)
		}
		if now.Sub(last) < silence {
			continue
		}
		if err := w.Pager.Page(ctx, text(o, now)); err != nil {
			return fmt.Errorf("page about order %d: %w", o.ID, err)
		}
		if err := w.Log.Record(ctx, o.ID, now); err != nil {
			return fmt.Errorf("record page about order %d: %w", o.ID, err)
		}
	}
	return nil
}

func text(o Order, now time.Time) string {
	return fmt.Sprintf("Order %d, %s: ready for %v",
		o.ID, o.Restaurant, now.Sub(o.ReadyAt).Round(time.Minute))
}
