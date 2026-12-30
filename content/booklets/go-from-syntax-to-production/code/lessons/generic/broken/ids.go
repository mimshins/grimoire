//go:build broken

package broken

import "example.com/lessons/generic"

type (
	OrderID   = generic.OrderID
	CourierID = generic.CourierID
)

func assign(order OrderID, courier CourierID) {}

func ids(order OrderID, courier CourierID, n int64) {
	assign(courier, order) // ERROR: cannot use courier (variable of int64 type CourierID) as OrderID value in argument to assign
	assign(order, n)       // ERROR: cannot use n (variable of type int64) as CourierID value in argument to assign
	_ = order == courier   // ERROR: invalid operation: order == courier (mismatched types OrderID and CourierID)

	assign(212, 1048211) // compiles, and is just as wrong
}
