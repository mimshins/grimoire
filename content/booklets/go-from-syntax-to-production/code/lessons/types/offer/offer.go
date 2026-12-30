// Package offer sends orders to couriers who might take them.
package offer

import (
	"context"
	"fmt"
)

// Texter sends a text message to a phone.
type Texter interface {
	Text(ctx context.Context, phone, message string) error
}

// Service offers orders to couriers.
type Service struct{ texts Texter }

// NewService returns a Service that sends its offers through texts.
func NewService(texts Texter) *Service { return &Service{texts: texts} }

// Send offers an order to the courier with this phone.
func (s *Service) Send(ctx context.Context, order int, phone string) error {
	message := fmt.Sprintf("Order %d is ready. Reply YES to take it.", order)
	if err := s.texts.Text(ctx, phone, message); err != nil {
		return fmt.Errorf("offering order %d: %w", order, err)
	}
	return nil
}
