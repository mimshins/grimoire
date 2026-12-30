package generic

// Integer is any type that is made of a whole number.
type Integer interface {
	~int | ~int8 | ~int16 | ~int32 | ~int64 |
		~uint | ~uint8 | ~uint16 | ~uint32 | ~uint64 | ~uintptr
}

// Sum adds up numbers and keeps their type.
func Sum[T Integer](numbers []T) T {
	var total T
	for _, n := range numbers {
		total += n
	}
	return total
}

// Meters is a distance.
type Meters int
