package shifts

import (
	"errors"
	"time"
)

// Deps is what the module needs from outside.
type Deps struct {
	Repository Repository
	Now        func() time.Time
}

// New returns the module's service, or says what is missing.
func New(d Deps) (*Service, error) {
	if d.Repository == nil || d.Now == nil {
		return nil, errors.New("shifts: Repository and Now are required")
	}
	return &Service{deps: d}, nil
}
