// Package payouts pays couriers for a week of deliveries.
package payouts

import (
	"errors"
	"fmt"
	"time"
)

// Errors that callers can match with [errors.Is].
var (
	ErrInvalidWeek = errors.New("not a week")
	ErrWeekOpen    = errors.New("week has not ended")
)

// Week is a week of work, Monday 00:00 UTC up to the next Monday.
type Week struct{ start time.Time }

// ParseWeek reads the date of a Monday, such as "2027-01-04".
func ParseWeek(s string) (Week, error) {
	start, err := time.Parse(time.DateOnly, s)
	if err != nil || start.Weekday() != time.Monday {
		return Week{}, fmt.Errorf("%w: %q is not the date of a Monday", ErrInvalidWeek, s)
	}
	return Week{start: start}, nil
}

// PreviousWeek returns the last week that ended before now.
func PreviousWeek(now time.Time) Week {
	day := now.UTC().Truncate(24 * time.Hour)
	sinceMonday := (int(day.Weekday()) + 6) % 7
	return Week{start: day.AddDate(0, 0, -sinceMonday-7)}
}

// Start is the first instant of the week.
func (w Week) Start() time.Time { return w.start }

// End is the first instant after the week.
func (w Week) End() time.Time { return w.start.AddDate(0, 0, 7) }

// String returns the date of the Monday.
func (w Week) String() string { return w.start.Format(time.DateOnly) }
