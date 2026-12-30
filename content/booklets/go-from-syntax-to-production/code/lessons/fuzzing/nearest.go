package fuzzing

import (
	"cmp"
	"slices"
	"time"
)

// Offer asks one courier whether they take an order.
type Offer struct {
	ID, OrderID, CourierID int64
	Meters                 int
	ExpiresAt              time.Time
}

func closer(a, b Offer) int {
	return cmp.Or(cmp.Compare(a.Meters, b.Meters), cmp.Compare(a.CourierID, b.CourierID))
}

// NearestSort is the function that Dispatch uses. It sorts offers in place.
func NearestSort(offers []Offer, n int) []Offer {
	slices.SortFunc(offers, closer)
	return offers[:min(n, len(offers))]
}

// NearestScan looks at each offer once and keeps the best n so far.
func NearestScan(offers []Offer, n int) []Offer {
	best := make([]Offer, 0, n+1)
	for _, o := range offers {
		i, _ := slices.BinarySearchFunc(best, o, closer)
		if i < n {
			best = slices.Insert(best, i, o)
			best = best[:min(n, len(best))]
		}
	}
	return best
}
