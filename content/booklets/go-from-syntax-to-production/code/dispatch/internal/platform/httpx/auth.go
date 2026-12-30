package httpx

import (
	"context"
	"errors"
	"net/http"
	"strings"
)

// Errors of authorization, for handlers to return.
var (
	// ErrUnauthenticated means there is no usable token.
	ErrUnauthenticated = errors.New("sign in first")
	// ErrForbidden means this kind of caller may never do this.
	ErrForbidden = errors.New("not allowed")
	// ErrNotFound answers a request for somebody else's object, so that the
	// answer does not say whether the object exists.
	ErrNotFound = errors.New("not found")
)

// Caller is who sent a request: staff, or else one courier.
type Caller struct {
	Staff     bool
	CourierID int64
}

// MayActFor reports whether the caller may see and do what is a courier's own.
func (c Caller) MayActFor(courierID int64) bool { return c.Staff || c.CourierID == courierID }

// Authenticator says who holds a token, or returns ErrUnauthenticated.
type Authenticator func(ctx context.Context, token string) (Caller, error)

type callerKey struct{}

// CallerFrom returns the caller that the router put in the context.
func CallerFrom(ctx context.Context) (Caller, bool) {
	c, ok := ctx.Value(callerKey{}).(Caller)
	return c, ok
}

// BearerToken returns the token of the Authorization header, or "".
func BearerToken(r *http.Request) string {
	scheme, token, ok := strings.Cut(r.Header.Get("Authorization"), " ")
	if !ok || !strings.EqualFold(scheme, "Bearer") {
		return ""
	}
	return token
}

// identify puts the caller of r in its context. A request without a valid token
// stays anonymous, which the wrappers below turn away.
func identify(auth Authenticator, r *http.Request) (*http.Request, error) {
	token := BearerToken(r)
	if token == "" || auth == nil {
		return r, nil
	}
	caller, err := auth(r.Context(), token)
	if errors.Is(err, ErrUnauthenticated) {
		return r, nil
	}
	if err != nil {
		return r, err
	}
	return r.WithContext(context.WithValue(r.Context(), callerKey{}, caller)), nil
}

// SignedIn lets any authenticated caller through to h.
func SignedIn(h func(http.ResponseWriter, *http.Request, Caller) error) HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) error {
		caller, ok := CallerFrom(r.Context())
		if !ok {
			return ErrUnauthenticated
		}
		return h(w, r, caller)
	}
}

// StaffOnly lets staff through to h.
func StaffOnly(h HandlerFunc) HandlerFunc {
	return SignedIn(func(w http.ResponseWriter, r *http.Request, c Caller) error {
		if !c.Staff {
			return ErrForbidden
		}
		return h(w, r)
	})
}

// CourierOnly lets a courier through to h, and tells h which one.
func CourierOnly(h func(http.ResponseWriter, *http.Request, int64) error) HandlerFunc {
	return SignedIn(func(w http.ResponseWriter, r *http.Request, c Caller) error {
		if c.Staff {
			return ErrForbidden
		}
		return h(w, r, c.CourierID)
	})
}
