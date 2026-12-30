package generic

import "time"

// Fresh is a value that is worth nothing after a certain time. The zero Fresh
// is stale.
type Fresh[T any] struct {
	value T
	until time.Time
}

// NewFresh returns value, good until the given time.
func NewFresh[T any](value T, until time.Time) Fresh[T] {
	return Fresh[T]{value: value, until: until}
}

// At returns the value, and false if it is stale by now.
func (f Fresh[T]) At(now time.Time) (T, bool) {
	if !now.Before(f.until) {
		var zero T
		return zero, false
	}
	return f.value, true
}
