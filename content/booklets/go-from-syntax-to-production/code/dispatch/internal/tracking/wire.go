package tracking

import (
	"errors"
	"time"
)

// Deps is what the module needs from outside.
type Deps struct {
	Repository Repository
	Deliveries Deliveries
	Duty       Duty
	Now        func() time.Time
	// Poll is how often a follower looks for news, and Heartbeat how long it
	// may be silent.
	Poll, Heartbeat time.Duration
}

// New returns the module's service, or says what is missing.
func New(d Deps) (*Service, error) {
	switch {
	case d.Repository == nil || d.Deliveries == nil || d.Duty == nil || d.Now == nil:
		return nil, errors.New("tracking: Repository, Deliveries, Duty and Now are required")
	case d.Poll <= 0 || d.Heartbeat <= 0:
		return nil, errors.New("tracking: Poll and Heartbeat must be positive")
	}
	return &Service{deps: d}, nil
}
