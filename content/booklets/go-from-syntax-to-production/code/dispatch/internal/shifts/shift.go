// Package shifts knows which couriers are on duty.
package shifts

import (
	"errors"
	"time"
)

// Errors that callers can match with [errors.Is].
var (
	ErrNotFound       = errors.New("no such open shift")
	ErrUnknownCourier = errors.New("unknown courier")
	ErrOnDuty         = errors.New("courier is already on duty")
)

// Courier is someone who can work a shift.
type Courier struct {
	ID         int64
	Name, Zone string
}

// Shift is a stretch of time a courier is on duty. EndedAt is zero while it
// lasts.
type Shift struct {
	ID                 int64
	Courier            Courier
	StartedAt, EndedAt time.Time
}
