package encoding

import (
	"fmt"
	"time"
)

// week is a week of work, named after its Monday.
type week struct{ monday time.Time }

// MarshalText implements [encoding.TextMarshaler].
func (w week) MarshalText() ([]byte, error) {
	return []byte(w.monday.Format(time.DateOnly)), nil
}

// UnmarshalText implements [encoding.TextUnmarshaler].
func (w *week) UnmarshalText(text []byte) error {
	day, err := time.Parse(time.DateOnly, string(text))
	if err != nil {
		return err
	}
	if day.Weekday() != time.Monday {
		return fmt.Errorf("%s is a %s, not a Monday", text, day.Weekday())
	}
	w.monday = day
	return nil
}
