package offer

import "fmt"

// Parse returns the one of values that prints as text.
func Parse[T fmt.Stringer](text string, values []T) (T, error) {
	for _, v := range values {
		if v.String() == text {
			return v, nil
		}
	}
	var zero T
	return zero, fmt.Errorf("%q is none of %v", text, values)
}
