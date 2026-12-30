// Package offers gets a ready order to exactly one courier and follows it until
// it is delivered.
package offers

import (
	"errors"
	"time"

	"example.com/dispatch/internal/geo"
	"example.com/money/v2"
)

// Errors that callers can match with [errors.Is].
var (
	ErrNotFound       = errors.New("not found")
	ErrInvalid        = errors.New("invalid order")
	ErrExists         = errors.New("order already exists")
	ErrNotReady       = errors.New("order is not waiting for a courier")
	ErrAlreadyOffered = errors.New("order already has open offers")
	ErrTaken          = errors.New("order was taken")
	ErrExpired        = errors.New("offer is no longer open")
	ErrBusy           = errors.New("courier already carries an order")
	ErrNotAssigned    = errors.New("order is not assigned to this courier")
)

// Status is where an order is in its life.
type Status string

// The statuses of an order.
const (
	Ready     Status = "ready"
	Assigned  Status = "assigned"
	Delivered Status = "delivered"
)

// Order is an order that needs, has, or had a courier.
type Order struct {
	ID              int64
	RestaurantID    int64
	Restaurant      string
	Pickup, Dropoff geo.Point
	Food, Tip       money.Amount
	Status          Status
	CourierID       int64 // zero while Ready
	ReadyAt         time.Time
	AssignedAt      time.Time
	DeliveredAt     time.Time
	TrackingToken   string
}

func (o Order) valid() bool {
	return o.ID > 0 && o.Restaurant != "" && o.Pickup.Valid() && o.Dropoff.Valid() &&
		o.Food.Sign() >= 0 && o.Tip.Sign() >= 0 &&
		o.Food.Currency() != (money.Currency{}) && o.Food.Currency() == o.Tip.Currency()
}

// Offer asks one courier whether they take an order.
type Offer struct {
	ID        int64 // zero until saved
	OrderID   int64
	CourierID int64
	Meters    int // from the courier to the restaurant
	ExpiresAt time.Time
}

// Courier is a courier who could take an order, and where they are.
type Courier struct {
	ID int64
	At geo.Point
}

// Leg is the part of a delivered order that one courier carried.
type Leg struct {
	OrderID   int64
	CourierID int64
	Meters    int
	Tip       money.Amount // the tip of the whole order
}
