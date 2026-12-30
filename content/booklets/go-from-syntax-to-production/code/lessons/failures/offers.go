package failures

import (
	"errors"
	"fmt"
	"net/http"
)

// ErrTaken means that another courier accepted the order first.
var ErrTaken = errors.New("already taken")

// TooFarError says how far away a courier was, and how far is allowed.
type TooFarError struct{ Meters, Limit int }

func (e *TooFarError) Error() string {
	return fmt.Sprintf("%d m away, the limit is %d m", e.Meters, e.Limit)
}

// Offers knows which courier has which order.
type Offers struct {
	Limit int // meters
	taken map[int]int
}

// NewOffers returns an empty Offers for couriers within limit meters.
func NewOffers(limit int) *Offers {
	return &Offers{Limit: limit, taken: map[int]int{}}
}

// Accept gives an order to a courier who is meters away from the kitchen.
//
// The error matches [ErrTaken] if somebody else was faster, and it holds a
// [*TooFarError] if the courier is outside the limit.
//
// Accept is not safe for concurrent use.
func (o *Offers) Accept(order, courier, meters int) error {
	if meters > o.Limit {
		return &TooFarError{Meters: meters, Limit: o.Limit}
	}
	if other, ok := o.taken[order]; ok && other != courier {
		return fmt.Errorf("%w by courier %d", ErrTaken, other)
	}
	o.taken[order] = courier
	return nil
}

// answer decides what a courier's phone is told about err.
func answer(err error) (status int, text string) {
	if err == nil {
		return http.StatusOK, "It's yours."
	}
	if errors.Is(err, ErrTaken) {
		return http.StatusConflict, "Somebody was faster."
	}
	if far, ok := errors.AsType[*TooFarError](err); ok {
		over := far.Meters - far.Limit
		return http.StatusForbidden, fmt.Sprintf("You're %d m too far away.", over)
	}
	return http.StatusInternalServerError, "That didn't work. Try again."
}
