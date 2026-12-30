package fuzzing

import "time"

// Roster asks who is on duty at most once a minute, from whoever needs to know
// first. The others wait for that answer.
type Roster struct {
	load  func() []string
	turn  chan struct{} // holds one token, which works as a lock
	names []string
	until time.Time
}

// NewRoster returns a Roster that gets the names from load.
func NewRoster(load func() []string) *Roster {
	return &Roster{load: load, turn: make(chan struct{}, 1)}
}

// Names returns the couriers on duty. The caller must not change them.
func (r *Roster) Names() []string {
	r.turn <- struct{}{}
	defer func() { <-r.turn }()
	if !time.Now().Before(r.until) {
		r.names = r.load()
		r.until = time.Now().Add(time.Minute)
	}
	return r.names
}
