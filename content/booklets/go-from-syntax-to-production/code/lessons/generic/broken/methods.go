//go:build broken

package broken

import (
	"math/rand/v2"

	"example.com/lessons/generic"
)

type dice interface{ N(n int) int }

var _ dice = rand.New(rand.NewPCG(1, 2)) // ERROR: *rand.Rand does not implement dice (wrong type for method N)

type perCourier[V any] = map[generic.CourierID]V

func (perCourier[V]) clear() {} // ERROR: cannot define new methods on generic alias type perCourier[V any]

type names[T any] []T

func (n names[string]) join() string {
	var all string
	for _, name := range n {
		all += name // ERROR: operator + not defined on all (variable of type string constrained by any)
	}
	return all
}

type comparer[T comparer[T]] interface{ Compare(T) int }

var _ comparer[int] // ERROR: int does not satisfy comparer[int] (missing method Compare)
