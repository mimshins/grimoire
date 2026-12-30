package tracking

import (
	"context"
	"fmt"
	"time"

	"example.com/dispatch/internal/geo"
)

// Repository stores positions. Its adapters must pass trackingtest.Run.
type Repository interface {
	Add(ctx context.Context, courierID int64, at geo.Point, now time.Time) error
	// Latest returns the last position of each of the couriers that was seen
	// since then. It takes the couriers so that its cost follows their number,
	// and not the number of positions ever recorded.
	Latest(ctx context.Context, couriers []int64, since time.Time) (map[int64]geo.Point, error)
	// Between returns a courier's positions after afterID that were recorded
	// in [from, to], in order. A zero to means no upper bound. It may return
	// only the first of many; ask again with the last ID.
	Between(ctx context.Context, courierID, afterID int64, from, to time.Time) ([]Position, error)
}

// Deliveries looks up what a tracking link points at.
type Deliveries interface {
	// ByToken returns ErrNotFound for a token that leads nowhere.
	ByToken(ctx context.Context, token string) (Delivery, error)
}

// Duty says who is working.
type Duty interface {
	IsOnDuty(ctx context.Context, courierID int64) (bool, error)
}

// Listener receives what happens to a delivery. An error from any method ends
// [Service.Follow].
type Listener interface {
	Position(Position) error
	// Delivered is the last call.
	Delivered() error
	// Heartbeat is called when nothing else has been for a while.
	Heartbeat() error
}

// Service is the use cases of this module.
type Service struct{ deps Deps }

// Record stores where a courier on duty is. Couriers off duty are not tracked.
func (s *Service) Record(ctx context.Context, courierID int64, at geo.Point) error {
	if !at.Valid() {
		return ErrInvalid
	}
	on, err := s.deps.Duty.IsOnDuty(ctx, courierID)
	if err != nil {
		return fmt.Errorf("record position of courier %d: %w", courierID, err)
	}
	if !on {
		return ErrOffDuty
	}
	return s.deps.Repository.Add(ctx, courierID, at, s.deps.Now())
}

// Latest returns where each of the couriers was last seen, if since then.
func (s *Service) Latest(
	ctx context.Context, couriers []int64, since time.Time,
) (map[int64]geo.Point, error) {
	return s.deps.Repository.Latest(ctx, couriers, since)
}

// Delivery returns what a tracking link points at.
func (s *Service) Delivery(ctx context.Context, token string) (Delivery, error) {
	return s.deps.Deliveries.ByToken(ctx, token)
}

// Follow tells listener about the delivery behind token, starting after the
// position afterID, until it is delivered or ctx ends. A customer sees only the
// positions recorded while their order was being carried.
func (s *Service) Follow(
	ctx context.Context, token string, afterID int64, listener Listener,
) error {
	ticker := time.NewTicker(s.deps.Poll)
	defer ticker.Stop()
	heard := time.Now()
	for {
		delivery, positions, err := s.news(ctx, token, afterID)
		if err != nil {
			return fmt.Errorf("follow delivery: %w", err)
		}
		for _, p := range positions {
			if err := listener.Position(p); err != nil {
				return err
			}
			afterID, heard = p.ID, time.Now()
		}
		if delivery.Done {
			return listener.Delivered()
		}
		if time.Since(heard) >= s.deps.Heartbeat {
			if err := listener.Heartbeat(); err != nil {
				return err
			}
			heard = time.Now()
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-ticker.C:
		}
	}
}

func (s *Service) news(
	ctx context.Context, token string, afterID int64,
) (Delivery, []Position, error) {
	d, err := s.deps.Deliveries.ByToken(ctx, token)
	if err != nil || d.CourierID == 0 {
		return d, nil, err
	}
	positions, err := s.deps.Repository.Between(ctx, d.CourierID, afterID, d.From, d.To)
	return d, positions, err
}
