//go:build broken

// Package offers decides who may carry an order.
package offers

import "example.com/lessons/layout/before/utils"

// Offer asks one courier to carry one order.
type Offer struct {
	Order   int
	Courier string
	Meters  int
}

// New offers an order at one point to a courier at another.
func New(order int, courier string, lat, lon, toLat, toLon float64) Offer {
	return Offer{Order: order, Courier: courier, Meters: utils.Meters(lat, lon, toLat, toLon)}
}
