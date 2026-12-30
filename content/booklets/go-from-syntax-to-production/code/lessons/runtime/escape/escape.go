// Package escape has five small functions for the compiler to comment on.
package escape

import "fmt"

// Position is where a courier was last seen.
type Position struct {
	Courier  int
	Lat, Lng float64
}

// North reports whether p is north of the river.
func North(p *Position) bool { return p.Lat > 52.09 }

// Check keeps its position to itself.
func Check(lat float64) bool {
	p := &Position{Courier: 212, Lat: lat}
	return North(p)
}

// New hands out a pointer to a position it has just made.
func New(courier int) *Position {
	p := Position{Courier: courier}
	return &p
}

// Show passes a position to a function that takes any value.
func Show(p Position) { fmt.Println(p) }

// Sum adds up n numbers in a slice whose size is known at run time only.
func Sum(n int) int {
	s := make([]int, n)
	total := 0
	for i := range s {
		s[i] = i
		total += s[i]
	}
	return total
}
