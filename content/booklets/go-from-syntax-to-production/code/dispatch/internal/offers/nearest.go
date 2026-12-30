package offers

import (
	"cmp"
	"slices"
	"time"

	"example.com/dispatch/internal/geo"
)

// nearest offers order to the n free couriers closest to its restaurant.
func nearest(order Order, free []Courier, n int, expires time.Time) []Offer {
	offers := make([]Offer, len(free))
	for i, c := range free {
		offers[i] = Offer{
			OrderID: order.ID, CourierID: c.ID,
			Meters: geo.Meters(c.At, order.Pickup), ExpiresAt: expires,
		}
	}
	slices.SortFunc(offers, func(a, b Offer) int {
		return cmp.Or(cmp.Compare(a.Meters, b.Meters), cmp.Compare(a.CourierID, b.CourierID))
	})
	return offers[:min(n, len(offers))]
}
