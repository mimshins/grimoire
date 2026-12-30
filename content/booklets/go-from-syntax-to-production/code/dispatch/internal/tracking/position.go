// Package tracking follows couriers and shows a customer where their food is.
package tracking

import (
	"errors"
	"time"

	"example.com/dispatch/internal/geo"
)

// Errors that callers can match with [errors.Is].
var (
	ErrNotFound = errors.New("no such tracking link")
	ErrInvalid  = errors.New("invalid position")
	ErrOffDuty  = errors.New("courier is not on duty")
)

// Position is where a courier was at some moment. IDs grow with time, so that
// a listener can say which one it saw last.
type Position struct {
	ID int64
	At time.Time
	geo.Point
}

// Delivery is what tracking needs to know about an order.
type Delivery struct {
	OrderID    int64
	Restaurant string
	Status     string
	CourierID  int64     // zero until a courier has the order
	From, To   time.Time // when the courier carried it; To is zero until done
	Done       bool
}
