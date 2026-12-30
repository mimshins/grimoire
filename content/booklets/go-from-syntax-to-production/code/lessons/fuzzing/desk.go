package fuzzing

import (
	"errors"
	"slices"
	"sync"
	"time"
)

// ErrClosed means that a courier can no longer accept an order.
var ErrClosed = errors.New("offer is no longer open")

const answerTime = 45 * time.Second

// Desk keeps the open offers. Each order has one round of them at a time.
type Desk struct {
	mu   sync.Mutex
	open map[int]*round // by order
}

type round struct{ couriers []string } // those who may still accept

// NewDesk returns a Desk without offers.
func NewDesk() *Desk { return &Desk{open: map[int]*round{}} }

// Offer shows an order to some couriers, who have 45 seconds to answer.
func (d *Desk) Offer(order int, couriers ...string) {
	d.mu.Lock()
	defer d.mu.Unlock()
	r := &round{couriers: slices.Clone(couriers)}
	d.open[order] = r
	time.AfterFunc(answerTime, func() { d.expire(order, r) })
}

// expire closes a round, unless the order has moved on to another one.
func (d *Desk) expire(order int, r *round) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.open[order] == r {
		delete(d.open, order)
	}
}

// Decline takes a courier off the offer. The last one to decline closes it.
func (d *Desk) Decline(order int, courier string) {
	d.mu.Lock()
	defer d.mu.Unlock()
	r := d.open[order]
	if r == nil {
		return
	}
	r.couriers = slices.DeleteFunc(r.couriers,
		func(name string) bool { return name == courier })
	if len(r.couriers) == 0 {
		delete(d.open, order)
	}
}

// Accept gives the order to a courier, or returns ErrClosed.
func (d *Desk) Accept(order int, courier string) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	r := d.open[order]
	if r == nil || !slices.Contains(r.couriers, courier) {
		return ErrClosed
	}
	delete(d.open, order)
	return nil
}

// IsOpen reports whether anybody may still accept the order.
func (d *Desk) IsOpen(order int) bool {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.open[order] != nil
}
