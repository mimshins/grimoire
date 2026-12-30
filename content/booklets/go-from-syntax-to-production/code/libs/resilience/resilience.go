// Package resilience tries the libraries for calls that fail.
package resilience

import (
	"context"
	"errors"
	"log/slog"
	"math/rand/v2"
	"time"

	"github.com/failsafe-go/failsafe-go"
	"github.com/failsafe-go/failsafe-go/circuitbreaker"
	"github.com/failsafe-go/failsafe-go/retrypolicy"
	"github.com/sony/gobreaker/v2"
	"golang.org/x/time/rate"
)

// ErrBadNumber is the fault of the caller. It says nothing about the service.
var ErrBadNumber = errors.New("no such number")

// NewBreaker returns a breaker for the text company.
func NewBreaker(log *slog.Logger) *gobreaker.CircuitBreaker[string] {
	return gobreaker.NewCircuitBreaker[string](gobreaker.Settings{
		Name:    "texts",
		Timeout: 30 * time.Second,
		ReadyToTrip: func(c gobreaker.Counts) bool {
			return c.ConsecutiveFailures >= 5
		},
		IsExcluded: func(err error) bool {
			return errors.Is(err, ErrBadNumber) || errors.Is(err, context.Canceled)
		},
		OnStateChange: func(name string, from, to gobreaker.State) {
			log.Warn("breaker", "name", name, "from", from.String(), "to", to.String())
		},
	})
}

// NewPolicies returns a retry around a breaker.
func NewPolicies() failsafe.Executor[string] {
	breaker := circuitbreaker.NewBuilder[string]().
		WithFailureThreshold(5).
		WithDelay(30 * time.Second).
		Build()
	retry := retrypolicy.NewBuilder[string]().
		WithMaxAttempts(3).
		WithBackoff(200*time.Millisecond, 2*time.Second).
		WithJitterFactor(0.5).
		AbortOnErrors(ErrBadNumber, circuitbreaker.ErrOpen).
		ReturnLastFailure().
		Build()
	return failsafe.With(retry, breaker)
}

// Sender repeats failed calls, but only while all callers together repeat few.
type Sender struct {
	send    func(ctx context.Context) error
	retries *rate.Limiter // ten at once, then one a second
}

// NewSender returns a Sender around send.
func NewSender(send func(context.Context) error) *Sender {
	return &Sender{send: send, retries: rate.NewLimiter(1, 10)}
}

// Send tries up to three times.
func (s *Sender) Send(ctx context.Context) error {
	for try := 1; ; try++ {
		err := s.send(ctx)
		if err == nil || try == 3 || !s.retries.Allow() {
			return err
		}
		select {
		case <-ctx.Done():
			return errors.Join(ctx.Err(), err)
		case <-time.After(rand.N(200 * time.Millisecond << (try - 1))):
		}
	}
}
