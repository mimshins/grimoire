package bank

import (
	"math/rand/v2"
	"time"
)

// BackoffStrategy decides how long to wait before the next try.
type BackoffStrategy interface {
	NextDelay(try int) time.Duration
}

// ExponentialBackoffStrategy doubles the delay after every try.
type ExponentialBackoffStrategy struct {
	base   time.Duration
	jitter bool
}

// NewExponentialBackoffStrategy returns an ExponentialBackoffStrategy.
func NewExponentialBackoffStrategy(
	base time.Duration, jitter bool,
) *ExponentialBackoffStrategy {
	return &ExponentialBackoffStrategy{base: base, jitter: jitter}
}

// NextDelay implements BackoffStrategy.
func (s *ExponentialBackoffStrategy) NextDelay(try int) time.Duration {
	delay := s.base << try
	if s.jitter {
		delay = rand.N(delay)
	}
	return delay
}

// ConstantBackoffStrategy always waits the same time.
type ConstantBackoffStrategy struct {
	delay time.Duration
}

// NewConstantBackoffStrategy returns a ConstantBackoffStrategy.
func NewConstantBackoffStrategy(delay time.Duration) *ConstantBackoffStrategy {
	return &ConstantBackoffStrategy{delay: delay}
}

// NextDelay implements BackoffStrategy.
func (s *ConstantBackoffStrategy) NextDelay(int) time.Duration { return s.delay }
