// Package guard limits how much is under way at once.
package guard

import (
	"context"
	"errors"
	"math/rand/v2"
	"net/http"
	"strconv"
)

// ErrFull means that too many calls to a service are waiting already.
var ErrFull = errors.New("too many calls under way")

// Bulkhead lets a fixed number of calls to one service be under way. It never
// waits.
type Bulkhead struct{ slots chan struct{} }

// NewBulkhead returns a Bulkhead for n calls.
func NewBulkhead(n int) *Bulkhead {
	return &Bulkhead{slots: make(chan struct{}, n)}
}

// Do calls f, or returns ErrFull if there is no room.
func (b *Bulkhead) Do(
	ctx context.Context, f func(context.Context) error,
) error {
	select {
	case b.slots <- struct{}{}:
		defer func() { <-b.slots }()
		return f(ctx)
	default:
		return ErrFull
	}
}

// Shed answers 503 when n requests are inside next already.
func Shed(n int, next http.Handler) http.Handler {
	slots := make(chan struct{}, n)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		select {
		case slots <- struct{}{}:
			defer func() { <-slots }()
			next.ServeHTTP(w, r)
		default:
			delay := strconv.Itoa(2 + rand.IntN(3))
			w.Header().Set("Retry-After", delay)
			http.Error(w, "busy, try again", http.StatusServiceUnavailable)
		}
	})
}
