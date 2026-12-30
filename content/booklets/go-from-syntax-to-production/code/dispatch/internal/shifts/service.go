package shifts

import (
	"context"
	"fmt"
	"time"
)

// Repository stores shifts. Its adapters must pass shiftstest.Run.
type Repository interface {
	// Start opens a shift, or returns ErrUnknownCourier or ErrOnDuty.
	Start(ctx context.Context, courierID int64, at time.Time) (Shift, error)
	// End closes an open shift, or returns ErrNotFound. With a courierID other
	// than zero, the shift of another courier is not found either.
	End(ctx context.Context, shiftID, courierID int64, at time.Time) (Shift, error)
	// OnDuty lists open shifts by courier.
	OnDuty(ctx context.Context) ([]Shift, error)
	IsOnDuty(ctx context.Context, courierID int64) (bool, error)
}

// Service is the use cases of this module.
type Service struct{ deps Deps }

// Start puts a courier on duty.
func (s *Service) Start(ctx context.Context, courierID int64) (Shift, error) {
	shift, err := s.deps.Repository.Start(ctx, courierID, s.deps.Now())
	if err != nil {
		return Shift{}, fmt.Errorf("start shift of courier %d: %w", courierID, err)
	}
	return shift, nil
}

// End takes whoever works the shift off duty.
func (s *Service) End(ctx context.Context, shiftID int64) (Shift, error) {
	return s.end(ctx, shiftID, 0)
}

// EndOwn ends a shift of this courier. Another courier's shift is not found.
func (s *Service) EndOwn(ctx context.Context, shiftID, courierID int64) (Shift, error) {
	if courierID <= 0 {
		return Shift{}, ErrNotFound
	}
	return s.end(ctx, shiftID, courierID)
}

func (s *Service) end(ctx context.Context, shiftID, courierID int64) (Shift, error) {
	shift, err := s.deps.Repository.End(ctx, shiftID, courierID, s.deps.Now())
	if err != nil {
		return Shift{}, fmt.Errorf("end shift %d: %w", shiftID, err)
	}
	return shift, nil
}

// OnDuty lists the open shifts.
func (s *Service) OnDuty(ctx context.Context) ([]Shift, error) {
	return s.deps.Repository.OnDuty(ctx)
}

// IsOnDuty reports whether a courier has an open shift.
func (s *Service) IsOnDuty(ctx context.Context, courierID int64) (bool, error) {
	return s.deps.Repository.IsOnDuty(ctx, courierID)
}
