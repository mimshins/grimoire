// Package payday sends a week's payouts to the bank.
package payday

import (
	"context"
	"errors"
	"fmt"
	"sync"

	"example.com/lessons/idioms/bank"
)

// ErrStopped means that five payments in a row failed for reasons other than
// an individual refusal, so the rest were not sent.
var ErrStopped = errors.New("five failures in a row, stopped sending")

// ErrBusy means that somebody is sending this week already.
var ErrBusy = errors.New("week is being sent")

// giveUpAfter is how many failures in a row mean that we stop.
const giveUpAfter = 5

type payer interface {
	Pay(ctx context.Context, p bank.Payment) error
}

// payouts remembers what has been sent.
type payouts interface {
	Unsent(ctx context.Context, week string) ([]bank.Payment, error)
	MarkSent(ctx context.Context, key string) error
}

// Payday sends weeks. The claims are kept in memory, so they hold for one
// process only.
type Payday struct {
	bank    payer
	payouts payouts

	mu      sync.Mutex
	claimed map[string]bool
}

// New returns a Payday that sends what p has not sent yet through b.
func New(b payer, p payouts) *Payday {
	return &Payday{bank: b, payouts: p, claimed: map[string]bool{}}
}

// claim reserves a week. The caller must call release when done with it.
func (d *Payday) claim(week string) (release func(), err error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.claimed[week] {
		return nil, fmt.Errorf("%s: %w", week, ErrBusy)
	}
	d.claimed[week] = true
	return func() {
		d.mu.Lock()
		defer d.mu.Unlock()
		delete(d.claimed, week)
	}, nil
}

// Send pays everybody who hasn't been paid for week, and returns how many were.
// One bad account doesn't stop the others.
func (d *Payday) Send(ctx context.Context, week string) (sent int, err error) {
	release, err := d.claim(week)
	if err != nil {
		return 0, err
	}
	defer release()

	payments, err := d.payouts.Unsent(ctx, week)
	if err != nil {
		return 0, fmt.Errorf("payouts of %s: %w", week, err)
	}
	var errs []error
	inARow := 0
	for _, p := range payments {
		if err := ctx.Err(); err != nil {
			errs = append(errs, err)
			break
		}
		if err := d.bank.Pay(ctx, p); err != nil {
			errs = append(errs, err)
			s, ok := errors.AsType[*bank.StatusError](err)
			if ok && s.Refused() {
				inARow = 0 // the bank is there, and said no
				continue
			}
			if inARow++; inARow == giveUpAfter {
				errs = append(errs, ErrStopped)
				break
			}
			continue
		}
		inARow = 0
		sent++
		if err := d.payouts.MarkSent(ctx, p.Key); err != nil {
			errs = append(errs, fmt.Errorf("mark %s as sent: %w", p.Key, err))
			break
		}
	}
	return sent, errors.Join(errs...)
}
