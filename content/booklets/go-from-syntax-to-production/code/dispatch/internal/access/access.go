// Package access knows who is calling: a courier who signed in with a PIN, or
// staff who hold the configured token. What a caller may then do is decided
// where the thing they ask for lives.
package access

import (
	"errors"
	"time"
)

// Errors that callers can match with [errors.Is].
var (
	// ErrBadCredentials does not say whether the courier or the PIN was wrong.
	ErrBadCredentials  = errors.New("wrong courier or PIN")
	ErrTooManyAttempts = errors.New("too many sign-in attempts, try later")
	ErrInvalidToken    = errors.New("invalid or expired token")
	ErrNotFound        = errors.New("not found")
)

// Caller is an authenticated caller: staff, or else one courier.
type Caller struct {
	Staff     bool
	CourierID int64
}

// Session is what a courier gets for a correct PIN.
type Session struct {
	Token     string
	ExpiresAt time.Time
}

// TokenHash is the SHA-256 of a session token, which is all that is stored.
type TokenHash [32]byte
