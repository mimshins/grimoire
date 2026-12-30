// Package offers decides who may carry an order.
package offers

import (
	"fmt"
	"slices"

	"example.com/lessons/layout/after/internal/geo"
)

// Offer asks one courier to carry one order.
type Offer struct {
	Order   int
	Courier string
	Meters  int // from the courier to the restaurant
}

// String returns the line that support reads out on the phone.
func (o Offer) String() string {
	return fmt.Sprintf("order %d, offered to %s, %d m away",
		o.Order, o.Courier, o.Meters)
}

// A Roster knows which couriers are on duty, and where.
type Roster interface {
	Near(p geo.Point, meters int) map[string]geo.Point
}

const reach = 2000 // meters

// Book holds the offers nobody has answered yet. The zero Book is empty and
// ready to use. It is not safe for concurrent use.
type Book struct{ open []Offer }

// Open offers an order to every courier on r who is within reach of the
// restaurant.
func (b *Book) Open(order int, restaurant geo.Point, r Roster) {
	for name, at := range r.Near(restaurant, reach) {
		b.open = append(b.open, Offer{
			Order: order, Courier: name, Meters: geo.Meters(at, restaurant),
		})
	}
}

// Withdraw drops all offers to a courier.
func (b *Book) Withdraw(courier string) {
	b.open = slices.DeleteFunc(b.open, func(o Offer) bool { return o.Courier == courier })
}

// Pending returns the open offers, nearest courier first.
func (b *Book) Pending() []Offer {
	return slices.SortedFunc(slices.Values(b.open), func(x, y Offer) int {
		return x.Meters - y.Meters
	})
}
