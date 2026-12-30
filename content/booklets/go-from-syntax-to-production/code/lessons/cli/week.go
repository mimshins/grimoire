// Package cli has the small pieces of a command line and of a configuration.
package cli

import (
	"fmt"
	"time"
)

// Week is a week of work, named after its Monday.
type Week struct{ monday time.Time }

// UnmarshalText implements [encoding.TextUnmarshaler].
func (w *Week) UnmarshalText(text []byte) error {
	day, err := time.Parse(time.DateOnly, string(text))
	if err != nil {
		return fmt.Errorf("want a date such as 2027-01-04")
	}
	if day.Weekday() != time.Monday {
		return fmt.Errorf("that is a %s, want a Monday", day.Weekday())
	}
	w.monday = day
	return nil
}

// MarshalText implements [encoding.TextMarshaler].
func (w Week) MarshalText() ([]byte, error) {
	if w.monday.IsZero() {
		return nil, nil
	}
	return []byte(w.monday.Format(time.DateOnly)), nil
}
