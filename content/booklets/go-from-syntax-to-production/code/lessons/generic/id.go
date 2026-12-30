package generic

import (
	"fmt"
	"strconv"
)

// ID is the number of a T. IDs of different things are different types.
type ID[T any] int64

// Order is what a customer asked for.
type Order struct {
	ID   ID[Order]
	Dish string
}

// Courier is a person on a bike.
type Courier struct {
	ID   ID[Courier]
	Name string
}

// The IDs that Dispatch passes around.
type (
	OrderID   = ID[Order]
	CourierID = ID[Courier]
)

// ParseID reads an ID as people type it.
func ParseID[T any](s string) (ID[T], error) {
	n, err := strconv.ParseInt(s, 10, 64)
	if err != nil {
		return 0, fmt.Errorf("reading an ID: %w", err)
	}
	if n <= 0 {
		return 0, fmt.Errorf("reading an ID: %d is not above 0", n)
	}
	return ID[T](n), nil
}

// PerCourier is a map with one entry for each courier.
type PerCourier[V any] = map[CourierID]V
