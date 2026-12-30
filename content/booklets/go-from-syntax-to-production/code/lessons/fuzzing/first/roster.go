package first

import (
	"sync"
	"time"
)

// Roster asks who is on duty at most once a minute.
type Roster struct {
	Load func() []string

	mu    sync.Mutex
	names []string
	until time.Time
}

// Names returns the couriers on duty.
func (r *Roster) Names() []string {
	r.mu.Lock()
	defer r.mu.Unlock()
	if !time.Now().Before(r.until) {
		r.names = r.Load()
		r.until = time.Now().Add(time.Minute)
	}
	return r.names
}
