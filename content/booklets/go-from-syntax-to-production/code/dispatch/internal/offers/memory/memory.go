// Package memory keeps orders and offers in memory, for tests.
package memory

import (
	"cmp"
	"context"
	"slices"
	"sync"
	"time"

	"example.com/dispatch/internal/offers"
)

type offer struct {
	offers.Offer
	status string
}

// Repository implements [offers.Repository]. It is safe for concurrent use.
type Repository struct {
	mu     sync.Mutex
	orders map[int64]offers.Order
	offers []offer // the offer with ID n is at n-1
	legs   []offers.Leg
}

// New returns an empty repository.
func New() *Repository { return &Repository{orders: map[int64]offers.Order{}} }

// Add implements [offers.Repository].
func (r *Repository) Add(_ context.Context, o offers.Order) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, ok := r.orders[o.ID]; ok {
		return offers.ErrExists
	}
	r.orders[o.ID] = o
	return nil
}

// Order implements [offers.Repository].
func (r *Repository) Order(_ context.Context, id int64) (offers.Order, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	o, ok := r.orders[id]
	if !ok {
		return offers.Order{}, offers.ErrNotFound
	}
	return o, nil
}

// OrderByToken implements [offers.Repository].
func (r *Repository) OrderByToken(_ context.Context, token string) (offers.Order, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, o := range r.orders {
		if o.TrackingToken == token {
			return o, nil
		}
	}
	return offers.Order{}, offers.ErrNotFound
}

// Waiting implements [offers.Repository].
func (r *Repository) Waiting(_ context.Context, now time.Time) ([]int64, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	var waiting []offers.Order
	for _, o := range r.orders {
		if o.Status == offers.Ready && !r.hasOpen(o.ID, now) {
			waiting = append(waiting, o)
		}
	}
	slices.SortFunc(waiting, func(a, b offers.Order) int {
		return cmp.Or(a.ReadyAt.Compare(b.ReadyAt), cmp.Compare(a.ID, b.ID))
	})
	ids := make([]int64, len(waiting))
	for i, o := range waiting {
		ids[i] = o.ID
	}
	return ids, nil
}

// Offered implements [offers.Repository].
func (r *Repository) Offered(_ context.Context, orderID int64) ([]int64, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	var ids []int64
	for _, o := range r.offers {
		if o.OrderID == orderID {
			ids = append(ids, o.CourierID)
		}
	}
	return ids, nil
}

// Carrying implements [offers.Repository].
func (r *Repository) Carrying(context.Context) ([]int64, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	var ids []int64
	for _, o := range r.orders {
		if o.Status == offers.Assigned {
			ids = append(ids, o.CourierID)
		}
	}
	return ids, nil
}

// SaveOffers implements [offers.Repository].
func (r *Repository) SaveOffers(
	_ context.Context, orderID int64, batch []offers.Offer, now time.Time,
) ([]offers.Offer, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	switch order, ok := r.orders[orderID]; {
	case !ok:
		return nil, offers.ErrNotFound
	case order.Status != offers.Ready:
		return nil, offers.ErrNotReady
	case r.hasOpen(orderID, now):
		return nil, offers.ErrAlreadyOffered
	}
	saved := slices.Clone(batch)
	for i := range saved {
		saved[i].ID = int64(len(r.offers) + 1)
		r.offers = append(r.offers, offer{Offer: saved[i], status: "open"})
	}
	return saved, nil
}

func (r *Repository) hasOpen(orderID int64, now time.Time) bool {
	return slices.ContainsFunc(r.offers, func(o offer) bool {
		return o.OrderID == orderID && o.open(now)
	})
}

func (o offer) open(now time.Time) bool { return o.status == "open" && o.ExpiresAt.After(now) }

// OpenOffers implements [offers.Repository].
func (r *Repository) OpenOffers(
	_ context.Context, courierID int64, now time.Time,
) ([]offers.Offer, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	var open []offers.Offer
	for _, o := range r.offers {
		if o.CourierID == courierID && o.open(now) {
			open = append(open, o.Offer)
		}
	}
	return open, nil
}

// Accept implements [offers.Repository].
func (r *Repository) Accept(
	_ context.Context, offerID, courierID int64, now time.Time,
) (offers.Order, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if offerID < 1 || offerID > int64(len(r.offers)) || r.offers[offerID-1].CourierID != courierID {
		return offers.Order{}, offers.ErrNotFound
	}
	accepted := &r.offers[offerID-1]
	order := r.orders[accepted.OrderID]
	switch {
	case accepted.status == "accepted":
		return order, nil
	case order.Status != offers.Ready:
		return offers.Order{}, offers.ErrTaken
	case !accepted.open(now):
		return offers.Order{}, offers.ErrExpired
	}
	for _, o := range r.orders {
		if o.Status == offers.Assigned && o.CourierID == courierID {
			return offers.Order{}, offers.ErrBusy
		}
	}
	for i := range r.offers {
		if o := &r.offers[i]; o.OrderID == order.ID && o.status == "open" {
			o.status = "closed"
		}
	}
	accepted.status = "accepted"
	order.Status, order.CourierID, order.AssignedAt = offers.Assigned, courierID, now
	r.orders[order.ID] = order
	return order, nil
}

// Expire implements [offers.Repository].
func (r *Repository) Expire(_ context.Context, now time.Time) (int, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	var n int
	for i := range r.offers {
		if o := &r.offers[i]; o.status == "open" && !o.open(now) {
			o.status = "expired"
			n++
		}
	}
	return n, nil
}

// Deliver implements [offers.Repository].
func (r *Repository) Deliver(
	_ context.Context, orderID, courierID int64, meters int, now time.Time,
) (offers.Order, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	order, ok := r.orders[orderID]
	if ok && order.Status == offers.Delivered && order.CourierID == courierID {
		return order, nil
	}
	if !ok || order.Status != offers.Assigned || order.CourierID != courierID {
		return offers.Order{}, offers.ErrNotAssigned
	}
	order.Status, order.DeliveredAt = offers.Delivered, now
	r.orders[orderID] = order
	r.legs = append(r.legs, offers.Leg{
		OrderID: orderID, CourierID: courierID, Meters: meters, Tip: order.Tip,
	})
	return order, nil
}

// Legs implements [offers.Repository].
func (r *Repository) Legs(_ context.Context, from, to time.Time) ([]offers.Leg, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	var legs []offers.Leg
	for _, l := range r.legs {
		if at := r.orders[l.OrderID].DeliveredAt; !at.Before(from) && at.Before(to) {
			legs = append(legs, l)
		}
	}
	slices.SortFunc(legs, func(a, b offers.Leg) int {
		return cmp.Or(cmp.Compare(a.OrderID, b.OrderID), cmp.Compare(a.CourierID, b.CourierID))
	})
	return legs, nil
}
