package offers

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"time"

	"example.com/dispatch/internal/geo"
)

// Repository stores orders, offers and legs. Its adapters must pass
// offerstest.Run; the guarantees about concurrency are theirs to keep.
type Repository interface {
	// Add stores a new order, or returns ErrExists.
	Add(ctx context.Context, order Order) error
	Order(ctx context.Context, id int64) (Order, error)
	OrderByToken(ctx context.Context, token string) (Order, error)

	// Waiting returns ready orders without an offer open at now, oldest first.
	Waiting(ctx context.Context, now time.Time) ([]int64, error)
	// Offered returns every courier who ever had an offer for the order.
	Offered(ctx context.Context, orderID int64) ([]int64, error)
	// Carrying returns the couriers who have an assigned order.
	Carrying(ctx context.Context) ([]int64, error)

	// SaveOffers stores all offers of one order, or none: ErrNotReady,
	// ErrAlreadyOffered. It returns them with their IDs.
	SaveOffers(ctx context.Context, orderID int64, offers []Offer, now time.Time) ([]Offer, error)
	// OpenOffers returns what a courier can accept at now.
	OpenOffers(ctx context.Context, courierID int64, now time.Time) ([]Offer, error)
	// Accept assigns the order to the courier and closes its other offers. Of
	// all who accept one order, exactly one succeeds. The others get ErrTaken,
	// and a late one ErrExpired. A courier who carries an order gets ErrBusy.
	// Accepting an offer that was already accepted succeeds again and returns
	// the order as it is now: the first answer may have been lost on the way.
	Accept(ctx context.Context, offerID, courierID int64, now time.Time) (Order, error)
	// Expire closes offers that ran out and says how many.
	Expire(ctx context.Context, now time.Time) (int, error)

	// Deliver marks the order delivered and records the courier's leg, or
	// returns ErrNotAssigned. The courier who delivered it may say so again,
	// and gets the order as it was first recorded.
	Deliver(ctx context.Context, orderID, courierID int64, meters int, now time.Time) (Order, error)
	// Legs returns the legs of orders delivered in [from, to).
	Legs(ctx context.Context, from, to time.Time) ([]Leg, error)
}

// Fleet says which couriers are on duty and where they are.
type Fleet interface {
	// Located returns couriers on duty with a position no older than since.
	Located(ctx context.Context, since time.Time) ([]Courier, error)
}

// maxPositionAge is how old a position may be and still say where a courier is.
const maxPositionAge = 10 * time.Minute

// Service is the use cases of this module.
type Service struct{ deps Deps }

// Add records an order that is ready to be picked up and gives it a tracking
// token. The status, courier and times of the argument are ignored.
func (s *Service) Add(ctx context.Context, o Order) (Order, error) {
	if !o.valid() {
		return Order{}, fmt.Errorf("%w: order %d", ErrInvalid, o.ID)
	}
	o.Status, o.CourierID = Ready, 0
	o.ReadyAt, o.AssignedAt, o.DeliveredAt = s.deps.Now(), time.Time{}, time.Time{}
	o.TrackingToken = s.deps.NewToken()
	if err := s.deps.Repository.Add(ctx, o); err != nil {
		return Order{}, fmt.Errorf("add order %d: %w", o.ID, err)
	}
	return o, nil
}

// Order returns one order.
func (s *Service) Order(ctx context.Context, id int64) (Order, error) {
	return s.deps.Repository.Order(ctx, id)
}

// CarriedOrder returns an order that this courier has or had. Any other order
// is not found.
func (s *Service) CarriedOrder(ctx context.Context, orderID, courierID int64) (Order, error) {
	order, err := s.deps.Repository.Order(ctx, orderID)
	if err != nil {
		return Order{}, err
	}
	if courierID <= 0 || order.CourierID != courierID {
		return Order{}, ErrNotFound
	}
	return order, nil
}

// ByToken returns the order a tracking link points at.
func (s *Service) ByToken(ctx context.Context, token string) (Order, error) {
	return s.deps.Repository.OrderByToken(ctx, token)
}

// Send offers a ready order to the nearest free couriers who have not had an
// offer for it. With dryRun it only says who would get one.
func (s *Service) Send(ctx context.Context, orderID int64, dryRun bool) ([]Offer, error) {
	order, err := s.deps.Repository.Order(ctx, orderID)
	if err != nil {
		return nil, err
	}
	if order.Status != Ready {
		return nil, ErrNotReady
	}
	free, err := s.free(ctx, orderID)
	if err != nil {
		return nil, fmt.Errorf("find couriers for order %d: %w", orderID, err)
	}
	offers := nearest(order, free, s.deps.Couriers, s.deps.Now().Add(s.deps.TTL))
	if dryRun || len(offers) == 0 {
		return offers, nil
	}
	saved, err := s.deps.Repository.SaveOffers(ctx, orderID, offers, s.deps.Now())
	if err != nil {
		return nil, fmt.Errorf("send offers for order %d: %w", orderID, err)
	}
	return saved, nil
}

// free returns the couriers on duty who carry nothing and are new to the order.
func (s *Service) free(ctx context.Context, orderID int64) ([]Courier, error) {
	located, err := s.deps.Fleet.Located(ctx, s.deps.Now().Add(-maxPositionAge))
	if err != nil {
		return nil, err
	}
	carrying, err := s.deps.Repository.Carrying(ctx)
	if err != nil {
		return nil, err
	}
	offered, err := s.deps.Repository.Offered(ctx, orderID)
	if err != nil {
		return nil, err
	}
	excluded := make(map[int64]bool, len(carrying)+len(offered))
	for _, id := range slices.Concat(carrying, offered) {
		excluded[id] = true
	}
	return slices.DeleteFunc(located, func(c Courier) bool { return excluded[c.ID] }), nil
}

// SendWaiting sends offers for every order that has none open, and returns how
// many offers went out. One order's failure does not stop the others.
func (s *Service) SendWaiting(ctx context.Context) (int, error) {
	waiting, err := s.deps.Repository.Waiting(ctx, s.deps.Now())
	if err != nil {
		return 0, fmt.Errorf("list waiting orders: %w", err)
	}
	var sent int
	var errs []error
	for _, id := range waiting {
		offers, err := s.Send(ctx, id, false)
		// Somebody else was faster: fine.
		if errors.Is(err, ErrAlreadyOffered) || errors.Is(err, ErrNotReady) {
			continue
		}
		sent += len(offers)
		errs = append(errs, err)
	}
	return sent, errors.Join(errs...)
}

// OpenOffers lists the offers a courier can still accept.
func (s *Service) OpenOffers(ctx context.Context, courierID int64) ([]Offer, error) {
	return s.deps.Repository.OpenOffers(ctx, courierID, s.deps.Now())
}

// Accept gives the order of an offer to its courier, if nobody was faster.
func (s *Service) Accept(ctx context.Context, offerID, courierID int64) (Order, error) {
	order, err := s.deps.Repository.Accept(ctx, offerID, courierID, s.deps.Now())
	if err != nil {
		return Order{}, fmt.Errorf("accept offer %d: %w", offerID, err)
	}
	return order, nil
}

// Expire closes the offers nobody answered in time.
func (s *Service) Expire(ctx context.Context) (int, error) {
	return s.deps.Repository.Expire(ctx, s.deps.Now())
}

// Deliver marks an order of this courier as delivered. Saying so twice is no
// mistake: the first answer may have been lost on the way.
func (s *Service) Deliver(ctx context.Context, orderID, courierID int64) (Order, error) {
	order, err := s.CarriedOrder(ctx, orderID, courierID)
	if err != nil {
		return Order{}, err
	}
	// Pickup and dropoff never change, so reading them first is safe.
	delivered, err := s.deps.Repository.Deliver(ctx, orderID, courierID,
		geo.Meters(order.Pickup, order.Dropoff), s.deps.Now())
	if err != nil {
		return Order{}, fmt.Errorf("deliver order %d: %w", orderID, err)
	}
	return delivered, nil
}

// Legs returns who carried what in [from, to).
func (s *Service) Legs(ctx context.Context, from, to time.Time) ([]Leg, error) {
	return s.deps.Repository.Legs(ctx, from, to)
}
