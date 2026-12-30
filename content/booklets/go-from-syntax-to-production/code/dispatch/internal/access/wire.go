package access

import (
	"crypto/rand"
	"errors"
	"time"
)

// Deps is what the module needs from outside.
type Deps struct {
	Repository Repository
	Now        func() time.Time
	// StaffToken is what staff present. Empty means nobody is staff.
	StaffToken string
	SessionTTL time.Duration
}

// New returns the module's service, or says what is missing.
func New(d Deps) (*Service, error) {
	switch {
	case d.Repository == nil || d.Now == nil:
		return nil, errors.New("access: Repository and Now are required")
	case d.SessionTTL <= 0:
		return nil, errors.New("access: SessionTTL must be positive")
	}
	return &Service{
		deps:  d,
		decoy: HashPIN(rand.Text()),
		slots: make(chan struct{}, hashSlots),
	}, nil
}
