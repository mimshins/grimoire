// Package shifts keeps track of who is on duty.
package shifts

import (
	"example.com/lessons/layout/after/internal/geo"
	"example.com/lessons/layout/after/internal/offers"
)

// Shifts is the duty list of one evening. It is not safe for concurrent use.
type Shifts struct {
	onDuty map[string]geo.Point
	book   *offers.Book
}

// New returns an empty duty list. When a shift ends, the courier's offers are
// withdrawn from book.
func New(book *offers.Book) *Shifts {
	return &Shifts{onDuty: map[string]geo.Point{}, book: book}
}

// Start puts a courier on duty at a point.
func (s *Shifts) Start(courier string, at geo.Point) { s.onDuty[courier] = at }

// End takes a courier off duty.
func (s *Shifts) End(courier string) {
	delete(s.onDuty, courier)
	s.book.Withdraw(courier)
}

// Near returns the couriers on duty within some meters of a point.
func (s *Shifts) Near(p geo.Point, meters int) map[string]geo.Point {
	near := map[string]geo.Point{}
	for name, at := range s.onDuty {
		if geo.Meters(at, p) <= meters {
			near[name] = at
		}
	}
	return near
}
