package generic

// Comparer is a type whose values can be put in order.
type Comparer[T Comparer[T]] interface {
	Compare(T) int
}

// Earliest returns the smallest of its arguments.
func Earliest[T Comparer[T]](first T, rest ...T) T {
	for _, t := range rest {
		if t.Compare(first) < 0 {
			first = t
		}
	}
	return first
}
