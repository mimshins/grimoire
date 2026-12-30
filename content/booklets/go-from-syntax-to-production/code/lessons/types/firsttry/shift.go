package firsttry

import "time"

// Shift is one courier's evening.
type Shift struct {
	Courier        string
	Started, Ended time.Time
}

// End closes the shift.
func (s Shift) End(at time.Time) { s.Ended = at }

// OnDuty reports whether the shift is still open.
func (s Shift) OnDuty() bool { return s.Ended.IsZero() }
