package failures

import (
	"errors"
	"fmt"
	"time"
)

// Shift is one evening's work for one zone.
type Shift struct {
	Zone       string
	Start, End time.Time
	Couriers   []int
}

// Validate reports everything that is wrong with s, not only the first thing.
func (s Shift) Validate() error {
	var errs []error
	if s.Zone == "" {
		errs = append(errs, errors.New("zone is empty"))
	}
	if !s.End.After(s.Start) {
		errs = append(errs, fmt.Errorf("ends at %s, not after its start at %s",
			s.End.Format("Mon 15:04"), s.Start.Format("Mon 15:04")))
	}
	if len(s.Couriers) == 0 {
		errs = append(errs, errors.New("nobody is working"))
	}
	return errors.Join(errs...)
}
