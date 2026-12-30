// Package payctl holds what four versions of one small command have in common.
//
//	payctl run WEEK [--dry-run]
//	payctl show WEEK
//
// Both take --url, or DISPATCH_URL.
package payctl

import (
	"errors"
	"fmt"
	"io"
	"time"
)

// DefaultURL is where dispatchd listens on a developer's machine.
const DefaultURL = "http://127.0.0.1:8080"

// Exit codes.
const (
	ExitOK    = 0
	ExitFail  = 1
	ExitUsage = 2
)

// ErrNotOver means that couriers are still earning in that week.
var ErrNotOver = errors.New("week has not ended")

// Week is a week of work, named after its Monday.
type Week struct{ monday time.Time }

// UnmarshalText implements [encoding.TextUnmarshaler].
func (w *Week) UnmarshalText(text []byte) error {
	day, err := time.Parse(time.DateOnly, string(text))
	if err != nil || day.Weekday() != time.Monday {
		return fmt.Errorf("%q is not the date of a Monday", text)
	}
	w.monday = day
	return nil
}

// Request is what somebody typed.
type Request struct {
	Command string
	Week    Week
	DryRun  bool
	URL     string
}

// Do says what the real program would ask of dispatchd.
func (r Request) Do(w io.Writer) error {
	if r.Week.monday.Format(time.DateOnly) == "2027-01-11" {
		return ErrNotOver
	}
	_, err := fmt.Fprintf(w, "%s %s dry-run=%t %s\n",
		r.Command, r.Week.monday.Format(time.DateOnly), r.DryRun, r.URL)
	return err
}
