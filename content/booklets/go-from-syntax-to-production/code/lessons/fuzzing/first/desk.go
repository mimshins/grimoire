package first

import (
	"errors"
	"slices"
	"sync"
	"time"
)

// ErrClosed means that a courier can no longer accept an order.
var ErrClosed = errors.New("offer is no longer open")

// Desk is the November version, which closes some offers too early.
type Desk struct {
	ttl  time.Duration
	mu   sync.Mutex
	open map[int][]string // order to the couriers who may still accept
}

// NewDesk returns a Desk whose offers stay open for ttl.
func NewDesk(ttl time.Duration) *Desk {
	return &Desk{ttl: ttl, open: map[int][]string{}}
}

// Offer shows an order to some couriers.
func (d *Desk) Offer(order int, couriers ...string) {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.open[order] = slices.Clone(couriers)
	time.AfterFunc(d.ttl, func() { d.expire(order) })
}

func (d *Desk) expire(order int) {
	d.mu.Lock()
	defer d.mu.Unlock()
	delete(d.open, order)
}

// Decline takes a courier off the offer. The last one to decline closes it.
func (d *Desk) Decline(order int, courier string) {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.open[order] = slices.DeleteFunc(d.open[order],
		func(name string) bool { return name == courier })
	if len(d.open[order]) == 0 {
		delete(d.open, order)
	}
}

// Accept gives the order to a courier, or returns ErrClosed.
func (d *Desk) Accept(order int, courier string) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	if !slices.Contains(d.open[order], courier) {
		return ErrClosed
	}
	delete(d.open, order)
	return nil
}

// IsOpen reports whether anybody may still accept the order.
func (d *Desk) IsOpen(order int) bool {
	d.mu.Lock()
	defer d.mu.Unlock()
	return len(d.open[order]) > 0
}
