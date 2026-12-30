// Package payday is the first version of the code that sends a week's payouts.
package payday

import (
	"context"
	"errors"
	"fmt"
	"log/slog"

	"example.com/lessons/idioms/before/bank"
)

// Payday sends weeks.
type Payday struct {
	Gateway bank.PaymentGateway
	Unpaid  func(ctx context.Context, week string) ([]*bank.Payment, error)
	Logger  *slog.Logger

	claimed map[string]bool
}

// Send pays everybody for a week.
func (d *Payday) Send(ctx context.Context, week string) error {
	if d.claimed[week] {
		return fmt.Errorf("week %s is being sent already", week)
	}
	if d.claimed == nil {
		d.claimed = map[string]bool{}
	}
	d.claimed[week] = true

	payments, err := d.Unpaid(ctx, week)
	if err != nil {
		d.claimed[week] = false
		return fmt.Errorf("payouts of %s: %w", week, err)
	}
	if len(payments) == 0 {
		return nil // nobody worked
	}
	var errs []error
	for _, p := range payments {
		if err := d.sendOne(ctx, p); err != nil {
			errs = append(errs, err)
		}
	}
	d.claimed[week] = false
	return errors.Join(errs...)
}

func (d *Payday) sendOne(ctx context.Context, p *bank.Payment) error {
	var err error
	for try := range 3 {
		if err = d.Gateway.CreatePayment(ctx, p); err == nil {
			return nil
		}
		d.Logger.WarnContext(ctx, "payment failed", "to", p.GetTo(), "try", try+1)
	}
	return fmt.Errorf("pay %s: %w", p.GetTo(), err)
}
