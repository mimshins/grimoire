//go:build broken && cycle

package utils

import (
	"fmt"

	"example.com/lessons/layout/before/offers"
)

// DescribeOffer returns the line that support reads out on the phone.
func DescribeOffer(o offers.Offer) string {
	return fmt.Sprintf("order %d, offered to %s, %d m away",
		o.Order, o.Courier, o.Meters)
}
