package access

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"errors"
	"fmt"
	"time"
)

// Repository stores PIN hashes, attempts and sessions. Its adapters must pass
// accesstest.Run.
type Repository interface {
	// PINHash returns ErrNotFound for a courier who cannot sign in.
	PINHash(ctx context.Context, courierID int64) (string, error)
	// Attempt counts one more sign-in attempt and returns how many there were
	// in the current window, this one included. A window starts with the first
	// attempt after the previous window is over. It is safe to call
	// concurrently, and for couriers who do not exist.
	Attempt(ctx context.Context, courierID int64, now time.Time, window time.Duration) (int, error)
	// ResetAttempts forgets the attempts of a courier.
	ResetAttempts(ctx context.Context, courierID int64) error

	// SaveSession stores a session and drops the courier's expired ones.
	SaveSession(ctx context.Context, token TokenHash, courierID int64, now, expires time.Time) error
	// Session returns whose unexpired session it is, or ErrNotFound.
	Session(ctx context.Context, token TokenHash, now time.Time) (int64, error)
	// DeleteSession removes a session, if there is one.
	DeleteSession(ctx context.Context, token TokenHash) error
}

// A six-digit PIN has a million values, so guessing has to be slow.
const (
	maxAttempts   = 5
	attemptWindow = 15 * time.Minute
)

// hashSlots bounds how many PINs are hashed at once. Each one takes 19 MiB, and
// anybody may ask.
const hashSlots = 4

// Service is the use cases of this module.
type Service struct {
	deps Deps
	// decoy stands in for the hash of a courier who does not exist, so that the
	// answer takes as long as for a wrong PIN.
	decoy string
	slots chan struct{}
}

// SignIn checks a courier's PIN and opens a session.
func (s *Service) SignIn(ctx context.Context, courierID int64, pin string) (Session, error) {
	now := s.deps.Now()
	// Count before checking: parallel guesses must not all see a low count.
	attempts, err := s.deps.Repository.Attempt(ctx, courierID, now, attemptWindow)
	if err != nil {
		return Session{}, fmt.Errorf("count sign-in attempt: %w", err)
	}
	if attempts > maxAttempts {
		return Session{}, ErrTooManyAttempts
	}
	if err := s.checkPIN(ctx, courierID, pin); err != nil {
		return Session{}, err
	}
	if err := s.deps.Repository.ResetAttempts(ctx, courierID); err != nil {
		return Session{}, fmt.Errorf("reset sign-in attempts: %w", err)
	}
	session := Session{Token: rand.Text(), ExpiresAt: now.Add(s.deps.SessionTTL)}
	err = s.deps.Repository.SaveSession(
		ctx, sha256.Sum256([]byte(session.Token)), courierID, now, session.ExpiresAt)
	if err != nil {
		return Session{}, fmt.Errorf("save session: %w", err)
	}
	return session, nil
}

func (s *Service) checkPIN(ctx context.Context, courierID int64, pin string) error {
	hash, err := s.deps.Repository.PINHash(ctx, courierID)
	unknown := errors.Is(err, ErrNotFound)
	if unknown {
		hash = s.decoy
	} else if err != nil {
		return fmt.Errorf("read PIN of courier %d: %w", courierID, err)
	}
	select {
	case s.slots <- struct{}{}:
		defer func() { <-s.slots }()
	case <-ctx.Done():
		return ctx.Err()
	}
	ok, err := verifyPIN(hash, pin)
	if err != nil {
		return fmt.Errorf("courier %d: %w", courierID, err)
	}
	if !ok || unknown {
		return ErrBadCredentials
	}
	return nil
}

// SignOut ends the session of token.
func (s *Service) SignOut(ctx context.Context, token string) error {
	return s.deps.Repository.DeleteSession(ctx, sha256.Sum256([]byte(token)))
}

// Authenticate says who holds token, or returns ErrInvalidToken.
func (s *Service) Authenticate(ctx context.Context, token string) (Caller, error) {
	hash := TokenHash(sha256.Sum256([]byte(token)))
	// Comparing hashes hides the length of the staff token too.
	staff := sha256.Sum256([]byte(s.deps.StaffToken))
	if s.deps.StaffToken != "" && subtle.ConstantTimeCompare(hash[:], staff[:]) == 1 {
		return Caller{Staff: true}, nil
	}
	courierID, err := s.deps.Repository.Session(ctx, hash, s.deps.Now())
	if errors.Is(err, ErrNotFound) {
		return Caller{}, ErrInvalidToken
	}
	if err != nil {
		return Caller{}, fmt.Errorf("read session: %w", err)
	}
	return Caller{CourierID: courierID}, nil
}
