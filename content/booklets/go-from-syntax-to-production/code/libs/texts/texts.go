// Package texts sends text messages no faster than the provider allows. It
// belongs to chapter 10.
package texts

import (
	"context"
	"fmt"

	"golang.org/x/time/rate"
)

// Sender sends text messages. It is safe for concurrent use.
type Sender struct {
	limit *rate.Limiter
	send  func(ctx context.Context, phone, text string) error
}

// NewSender returns a Sender for ten messages a second, five of them at once.
func NewSender(
	send func(ctx context.Context, phone, text string) error,
) *Sender {
	return &Sender{limit: rate.NewLimiter(10, 5), send: send}
}

// Send waits for its turn and sends a message.
func (s *Sender) Send(ctx context.Context, phone, text string) error {
	if err := s.limit.Wait(ctx); err != nil {
		return fmt.Errorf("waiting to send a text: %w", err)
	}
	return s.send(ctx, phone, text)
}
