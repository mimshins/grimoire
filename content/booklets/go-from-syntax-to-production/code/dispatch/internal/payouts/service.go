package payouts

import (
	"context"
	"fmt"
	"time"
)

// Repository stores what was paid. Its adapters must pass payoutstest.Run.
type Repository interface {
	// Save stores, atomically, the payouts of couriers who have none for the
	// week yet, and says how many those were. Nobody is paid twice, however
	// often or concurrently it is called.
	Save(ctx context.Context, week Week, payouts []Payout, now time.Time) (int, error)
	// List returns the payouts of a week by courier, without their lines.
	List(ctx context.Context, week Week) ([]Payout, error)
}

// Legs says who carried what.
type Legs interface {
	// Delivered returns the legs of orders delivered in [from, to).
	Delivered(ctx context.Context, from, to time.Time) ([]Leg, error)
}

// Run is the result of paying, or previewing, a week.
type Run struct {
	Week    Week
	DryRun  bool
	Created int
	Payouts []Payout
}

// Service is the use cases of this module.
type Service struct{ deps Deps }

// Pay pays a week that has ended. Paying it again pays nobody twice. With
// dryRun it computes the amounts and writes nothing, ended week or not.
func (s *Service) Pay(ctx context.Context, week Week, dryRun bool) (Run, error) {
	if !dryRun && s.deps.Now().Before(week.End()) {
		return Run{}, ErrWeekOpen
	}
	legs, err := s.deps.Legs.Delivered(ctx, week.Start(), week.End())
	if err != nil {
		return Run{}, fmt.Errorf("read week %s: %w", week, err)
	}
	computed, err := Compute(legs)
	if err != nil {
		return Run{}, err
	}
	run := Run{Week: week, DryRun: dryRun, Payouts: computed}
	if dryRun {
		return run, nil
	}
	if run.Created, err = s.deps.Repository.Save(ctx, week, computed, s.deps.Now()); err != nil {
		return Run{}, fmt.Errorf("save week %s: %w", week, err)
	}
	// What is stored is what was paid, which an earlier run may have decided.
	run.Payouts, err = s.List(ctx, week)
	return run, err
}

// PayPrevious pays the week that ended last.
func (s *Service) PayPrevious(ctx context.Context) (Run, error) {
	return s.Pay(ctx, PreviousWeek(s.deps.Now()), false)
}

// List returns what was paid for a week.
func (s *Service) List(ctx context.Context, week Week) ([]Payout, error) {
	payouts, err := s.deps.Repository.List(ctx, week)
	if err != nil {
		return nil, fmt.Errorf("list payouts of %s: %w", week, err)
	}
	return payouts, nil
}
