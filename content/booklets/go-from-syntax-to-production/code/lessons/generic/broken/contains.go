//go:build broken

// Package broken doesn't compile, line by line. Each mistake has the compiler's
// answer in a comment next to it.
package broken

func contains[T comparable](list []T, want T) bool {
	for have := range list {
		if have == want { // ERROR: invalid operation: have == want (mismatched types int and T)
			return true
		}
	}
	return false
}

func containsAny[T any](list []T, want T) bool {
	for _, have := range list {
		if have == want { // ERROR: invalid operation: have == want (incomparable types in type set)
			return true
		}
	}
	return false
}
