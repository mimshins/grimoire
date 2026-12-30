//go:build broken

package broken

import (
	"cmp"
	"time"
)

type meters int

func sum[T int | int64](numbers []T) T {
	var total T
	for _, n := range numbers {
		total += n
	}
	return total
}

func largest[T cmp.Ordered](a, b T) T { return max(a, b) }

type idOrName interface{ int | string }

var who idOrName // ERROR: cannot use type idOrName outside a type constraint: interface contains type constraints

type (
	courier struct{ Name string }
	kitchen struct{ Name string }
)

func label[T courier | kitchen](v T) string {
	return v.Name // ERROR: v.Name undefined (type T has no field or method Name)
}

func constraints(now time.Time) {
	sum([]meters{1900, 300}) // ERROR: meters does not satisfy int | int64 (possibly missing ~ for int in int | int64)
	largest(now, now)        // ERROR: time.Time does not satisfy cmp.Ordered (time.Time missing in ~int | ~int8 | ~int16 | ~int32 | ~int64 | ~uint | ~uint8 | ~uint16 | ~uint32 | ~uint64 | ~uintptr | ~float32 | ~float64 | ~string)
}
