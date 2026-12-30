package memory

import "sync"

// Desk hands out free couriers, and makes callers wait when there are none.
type Desk struct {
	mu   sync.Mutex // guards free
	back *sync.Cond // somebody came back
	free []string
}

// NewDesk returns a desk without couriers.
func NewDesk() *Desk {
	d := &Desk{}
	d.back = sync.NewCond(&d.mu)
	return d
}

// Take waits for a free courier.
func (d *Desk) Take() string {
	d.mu.Lock()
	defer d.mu.Unlock()
	for len(d.free) == 0 {
		d.back.Wait() // unlocks, sleeps, and locks again
	}
	name := d.free[0]
	d.free = d.free[1:]
	return name
}

// Return puts a courier back.
func (d *Desk) Return(name string) {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.free = append(d.free, name)
	d.back.Signal()
}
