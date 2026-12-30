package escape

import "testing"

// four and five are variables, or the compiler would see the sizes.
var four, five = 4, 5

func TestAllocations(t *testing.T) {
	var total int
	for _, c := range []struct {
		name string
		f    func()
		want float64
	}{
		{"New, inlined, and nobody keeps the pointer", func() { total += New(212).Courier }, 0},
		{"Sum of 4", func() { total += Sum(four) }, 0},
		{"Sum of 5", func() { total += Sum(five) }, 1},
	} {
		if got := testing.AllocsPerRun(100, c.f); got != c.want {
			t.Errorf("%s: %v allocations, want %v", c.name, got, c.want)
		}
	}
}
