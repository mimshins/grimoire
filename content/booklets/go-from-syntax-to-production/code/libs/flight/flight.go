// Package flight answers many equal questions with one calculation. It belongs
// to chapter 9.
package flight

import (
	"context"
	"fmt"
	"time"

	"golang.org/x/sync/singleflight"
)

// Route works out how long a delivery in a zone takes right now.
type Route func(ctx context.Context, zone string) (time.Duration, error)

// Estimates tells customers how long a delivery takes.
type Estimates struct {
	route  Route
	asking singleflight.Group
}

// NewEstimates returns estimates that are worked out by route.
func NewEstimates(route Route) *Estimates { return &Estimates{route: route} }

// For returns the estimate for a zone. Callers who ask for the same zone at the
// same time share one answer.
func (e *Estimates) For(
	ctx context.Context, zone string,
) (time.Duration, error) {
	answer := e.asking.DoChan(zone, func() (any, error) {
		ctx, cancel := context.WithTimeout(
			context.WithoutCancel(ctx), 2*time.Second)
		defer cancel()
		return e.route(ctx, zone)
	})
	select {
	case <-ctx.Done():
		return 0, fmt.Errorf("estimate for %s: %w", zone, ctx.Err())
	case a := <-answer:
		if a.Err != nil {
			return 0, fmt.Errorf("estimate for %s: %w", zone, a.Err)
		}
		return a.Val.(time.Duration), nil
	}
}
