// Package solutions answers the exercises about idioms.
package solutions

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"math/rand/v2"
	"net/http"
	"strconv"
	"sync"
	"time"
)

// Exercise 1.

// Accept lets a courier take an order.
func Accept(orderID, courierID int64) string {
	return fmt.Sprintf("courier %d takes order %d", courierID, orderID)
}

// Assign gives an order to a courier who wasn't asked. A dispatcher says why.
func Assign(orderID, courierID int64, reason string) string {
	return fmt.Sprintf("courier %d gets order %d: %s", courierID, orderID, reason)
}

// Exercise 2.

// Rules is a configuration in which 0 means something.
type Rules struct {
	FreeWait *time.Duration // 10m if nil
}

func (r Rules) freeWait() time.Duration {
	return *cmp.Or(r.FreeWait, new(10*time.Minute))
}

// Exercise 3.

type payment struct{ to, amount string }

// payAll pays at most four at a time and returns every error.
func payAll(
	ctx context.Context, ps []payment, pay func(context.Context, payment) error,
) error {
	errs := make([]error, len(ps))
	slots := make(chan struct{}, 4)
	var wg sync.WaitGroup
	for i, p := range ps {
		slots <- struct{}{}
		wg.Go(func() {
			defer func() { <-slots }()
			errs[i] = pay(ctx, p)
		})
	}
	wg.Wait()
	return errors.Join(errs...)
}

// Exercise 4.

type tagged struct {
	next http.RoundTripper
	id   func() string
}

func (t tagged) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	r.Header.Set("X-Request-Id", t.id())
	return t.next.RoundTrip(r)
}

// Exercise 6.

// atLeast returns how long the server wants us to wait, or 0. If that is more
// than half a minute, ok is false, and the caller should return the error.
func atLeast(h http.Header) (wait time.Duration, ok bool) {
	seconds, err := strconv.Atoi(h.Get("Retry-After"))
	if err != nil || seconds < 0 {
		return 0, true
	}
	if seconds > 30 {
		return 0, false
	}
	return time.Duration(seconds) * time.Second, true
}

// Exercise 7.

// ErrOpen means that the call wasn't made.
var ErrOpen = errors.New("breaker is open")

// Breaker stops calling a service that keeps failing.
type Breaker struct {
	limit int
	rest  time.Duration

	mu     sync.Mutex
	failed int
	until  time.Time
	asking bool
	era    int // changes whenever the breaker opens or closes
}

// NewBreaker returns a closed Breaker.
func NewBreaker(limit int, rest time.Duration) *Breaker {
	return &Breaker{limit: limit, rest: rest}
}

// Do calls f, or returns ErrOpen. A panic in f counts as a failure.
func (b *Breaker) Do(f func() error) error {
	era, ok := b.admit()
	if !ok {
		return ErrOpen
	}
	err := errors.New("panic")
	defer func() { b.record(era, err) }()
	err = f()
	return err
}

func (b *Breaker) admit() (era int, ok bool) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.failed < b.limit {
		return b.era, true
	}
	if b.asking || time.Now().Before(b.until) {
		return 0, false
	}
	b.asking = true
	b.era++
	return b.era, true
}

func (b *Breaker) record(era int, err error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if era != b.era {
		return // an answer from before the breaker opened
	}
	b.asking = false
	if err == nil {
		if b.failed >= b.limit {
			b.era++
		}
		b.failed = 0
		return
	}
	b.failed++
	if b.failed >= b.limit {
		b.until = time.Now().Add(b.rest)
		b.era++
	}
}

// Exercise 8.

// Shed lets n requests into next. The last few places are for important ones.
func Shed(
	n, reserved int, important func(*http.Request) bool, next http.Handler,
) http.Handler {
	var mu sync.Mutex
	inside := 0
	enter := func(limit int) bool {
		mu.Lock()
		defer mu.Unlock()
		if inside >= limit {
			return false
		}
		inside++
		return true
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		limit := n - reserved
		if important(r) {
			limit = n
		}
		if !enter(limit) {
			w.Header().Set("Retry-After", strconv.Itoa(2+rand.IntN(3)))
			http.Error(w, "busy, try again", http.StatusServiceUnavailable)
			return
		}
		defer func() {
			mu.Lock()
			defer mu.Unlock()
			inside--
		}()
		next.ServeHTTP(w, r)
	})
}
