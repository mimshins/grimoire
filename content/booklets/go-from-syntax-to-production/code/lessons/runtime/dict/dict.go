// Package dict has one method call, once through an interface and once through
// a type parameter.
package dict

// Lengther is anything with a length in meters.
type Lengther interface{ Length() int }

// Through calls the method through the table of the interface.
//
//go:noinline
func Through(l Lengther) int { return l.Length() }

// Shared calls the method through the dictionary.
//
//go:noinline
func Shared[T Lengther](l T) int { return l.Length() }

type leg struct{ meters int }

// Length returns the length in meters.
func (l *leg) Length() int { return l.meters }

// Both calls one after the other.
func Both() int {
	l := &leg{1900}
	return Through(l) + Shared(l)
}
