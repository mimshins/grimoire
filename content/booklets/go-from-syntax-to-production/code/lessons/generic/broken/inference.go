//go:build broken

package broken

import "example.com/lessons/generic"

func inference(n int64, seats int, s string) {
	largest(n, seats)               // ERROR: in call to largest, type int of seats does not match inferred type int64 for T
	id, err := generic.ParseID("5") // ERROR: in call to generic.ParseID, cannot infer T
	_, _ = id, err
	find := contains // ERROR: cannot use generic function contains without instantiation
	_ = find
}

func zero[T any]() T {
	return nil // ERROR: cannot use nil as T value in return statement
}
