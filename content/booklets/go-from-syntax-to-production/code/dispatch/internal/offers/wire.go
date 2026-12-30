package offers

import (
	"errors"
	"time"
)

// Deps is what the module needs from outside.
type Deps struct {
	Repository Repository
	Fleet      Fleet
	Now        func() time.Time
	// NewToken returns an unguessable string, such as rand.Text does.
	NewToken func() string
	// Couriers is how many couriers get an offer at once, and TTL how long
	// they have to answer.
	Couriers int
	TTL      time.Duration
}

// New returns the module's service, or says what is missing.
func New(d Deps) (*Service, error) {
	switch {
	case d.Repository == nil || d.Fleet == nil:
		return nil, errors.New("offers: Repository and Fleet are required")
	case d.Now == nil || d.NewToken == nil:
		return nil, errors.New("offers: Now and NewToken are required")
	case d.Couriers <= 0 || d.TTL <= 0:
		return nil, errors.New("offers: Couriers and TTL must be positive")
	}
	return &Service{deps: d}, nil
}
