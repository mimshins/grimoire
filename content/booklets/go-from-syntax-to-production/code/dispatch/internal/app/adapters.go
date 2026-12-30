package app

import (
	"context"
	"errors"
	"time"

	"example.com/dispatch/internal/access"
	"example.com/dispatch/internal/offers"
	"example.com/dispatch/internal/payouts"
	"example.com/dispatch/internal/platform/httpx"
	"example.com/dispatch/internal/tracking"
)

// The types here are how one module answers another's port. No module imports
// another; only this package knows them all.

// fleet is shifts and tracking, seen by offers.
type fleet struct{ app *App }

// Located implements [offers.Fleet].
func (f fleet) Located(ctx context.Context, since time.Time) ([]offers.Courier, error) {
	open, err := f.app.shifts.OnDuty(ctx)
	if err != nil {
		return nil, err
	}
	ids := make([]int64, len(open))
	for i, shift := range open {
		ids[i] = shift.Courier.ID
	}
	latest, err := f.app.tracking.Latest(ctx, ids, since)
	if err != nil {
		return nil, err
	}
	couriers := make([]offers.Courier, 0, len(open))
	for _, shift := range open {
		if at, ok := latest[shift.Courier.ID]; ok {
			couriers = append(couriers, offers.Courier{ID: shift.Courier.ID, At: at})
		}
	}
	return couriers, nil
}

// deliveries is offers, seen by tracking.
type deliveries struct{ offers *offers.Service }

// ByToken implements [tracking.Deliveries].
func (d deliveries) ByToken(ctx context.Context, token string) (tracking.Delivery, error) {
	o, err := d.offers.ByToken(ctx, token)
	if errors.Is(err, offers.ErrNotFound) {
		return tracking.Delivery{}, tracking.ErrNotFound
	}
	if err != nil {
		return tracking.Delivery{}, err
	}
	return tracking.Delivery{
		OrderID: o.ID, Restaurant: o.Restaurant, Status: string(o.Status),
		CourierID: o.CourierID, From: o.AssignedAt, To: o.DeliveredAt,
		Done: o.Status == offers.Delivered,
	}, nil
}

// legs is offers, seen by payouts.
type legs struct{ offers *offers.Service }

// Delivered implements [payouts.Legs].
func (l legs) Delivered(ctx context.Context, from, to time.Time) ([]payouts.Leg, error) {
	carried, err := l.offers.Legs(ctx, from, to)
	if err != nil {
		return nil, err
	}
	out := make([]payouts.Leg, len(carried))
	for i, leg := range carried {
		out[i] = payouts.Leg(leg)
	}
	return out, nil
}

// authenticate is access, seen by the HTTP router.
func (a *App) authenticate(ctx context.Context, token string) (httpx.Caller, error) {
	caller, err := a.access.Authenticate(ctx, token)
	if errors.Is(err, access.ErrInvalidToken) {
		return httpx.Caller{}, httpx.ErrUnauthenticated
	}
	return httpx.Caller(caller), err
}
