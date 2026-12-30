package collections

import (
	"cmp"
	"fmt"
	"slices"
	"testing"
)

func Example_append() {
	onDuty := make([]string, 0, 4)
	onDuty = append(onDuty, "Aya", "Joost", "Wim")

	north := append(onDuty, "Lotte")
	south := append(onDuty, "Hamza")

	fmt.Println(north)
	fmt.Println(south)
	// Output:
	// [Aya Joost Wim Hamza]
	// [Aya Joost Wim Hamza]
}

func Example_appendFull() {
	onDuty := []string{"Aya", "Joost", "Wim"}

	north := append(onDuty, "Lotte")
	south := append(onDuty, "Hamza")

	fmt.Println(north)
	fmt.Println(south)
	// Output:
	// [Aya Joost Wim Lotte]
	// [Aya Joost Wim Hamza]
}

func Example_clip() {
	onDuty := make([]string, 0, 4)
	onDuty = append(onDuty, "Aya", "Joost", "Wim")

	north := append(slices.Clip(onDuty), "Lotte")
	south := append(slices.Clip(onDuty), "Hamza")

	fmt.Println(north)
	fmt.Println(south)
	// Output:
	// [Aya Joost Wim Lotte]
	// [Aya Joost Wim Hamza]
}

// The first capacities differ with -race, so the test compares from 32 on.
func TestGrowth(t *testing.T) {
	var s, caps []int
	last := -1
	for i := range 2000 {
		s = append(s, i)
		if cap(s) != last {
			last = cap(s)
			caps = append(caps, last)
		}
	}
	want := []int{32, 64, 128, 256, 512, 848, 1280, 1792, 2560}
	if len(caps) < len(want) || !slices.Equal(caps[len(caps)-len(want):], want) {
		t.Errorf("capacities = %v, want them to end in %v", caps, want)
	}
}

func Example_view() {
	route := []string{"kitchen", "bridge", "park", "door"}
	middle := route[1:3]
	fmt.Println(middle, len(middle), cap(middle))

	middle[0] = "tunnel"
	fmt.Println(route)

	middle = append(middle, "station")
	fmt.Println(route)
	// Output:
	// [bridge park] 2 3
	// [kitchen tunnel park door]
	// [kitchen tunnel park station]
}

func Example_array() {
	a := [3]int{1, 2, 3}
	b := a
	b[0] = 99
	fmt.Println(a, b, a == [3]int{1, 2, 3})
	// Output: [1 2 3] [99 2 3] true
}

type courier struct {
	Name   string
	Meters int
	Rating float64
	Busy   bool
}

func Example_rangeCopies() {
	couriers := []courier{{Name: "Wim"}, {Name: "Aya"}}
	for _, c := range couriers {
		c.Busy = true
	}
	fmt.Println(couriers[0].Busy)

	for i := range couriers {
		couriers[i].Busy = true
	}
	fmt.Println(couriers[0].Busy)
	// Output:
	// false
	// true
}

func Example_sort() {
	near := []courier{
		{Name: "Joost", Meters: 700, Rating: 4.2},
		{Name: "Wim", Meters: 400, Rating: 4.7},
		{Name: "Aya", Meters: 400, Rating: 4.9},
	}
	slices.SortFunc(near, func(a, b courier) int {
		return cmp.Or(
			cmp.Compare(a.Meters, b.Meters),
			cmp.Compare(b.Rating, a.Rating),
			cmp.Compare(a.Name, b.Name),
		)
	})
	for _, c := range near {
		fmt.Println(c.Name, c.Meters, c.Rating)
	}
	// Output:
	// Aya 400 4.9
	// Wim 400 4.7
	// Joost 700 4.2
}

func Example_delete() {
	queue := []string{"Aya", "Joost", "Wim", "Lotte"}
	alias := queue
	queue = slices.DeleteFunc(queue, func(name string) bool { return name == "Joost" })
	fmt.Printf("%q\n%q\n", queue, alias)
	// Output:
	// ["Aya" "Wim" "Lotte"]
	// ["Aya" "Wim" "Lotte" ""]
}

// Shift is one evening's duty list.
type Shift struct{ couriers []string }

// NewShift copies names, so later changes by the caller don't reach the shift.
func NewShift(names []string) *Shift {
	return &Shift{couriers: slices.Clone(names)}
}

// Couriers returns a copy that the caller may change.
func (s *Shift) Couriers() []string { return slices.Clone(s.couriers) }

func TestShiftKeepsItsList(t *testing.T) {
	names := []string{"Wim", "Aya"}
	shift := NewShift(names)
	names[0] = "nobody"
	shift.Couriers()[1] = "nobody"
	if got, want := shift.Couriers(), []string{"Wim", "Aya"}; !slices.Equal(got, want) {
		t.Errorf("Couriers() = %q, want %q", got, want)
	}
}

func Example_clear() {
	busy := []int{4, 8, 15}
	clear(busy)
	fmt.Println(busy)
	// Output: [0 0 0]
}

func BenchmarkGrow(b *testing.B) {
	for b.Loop() {
		var ids []int64
		for i := range int64(10_000) {
			ids = append(ids, i)
		}
	}
}

func BenchmarkSized(b *testing.B) {
	for b.Loop() {
		ids := make([]int64, 0, 10_000)
		for i := range int64(10_000) {
			ids = append(ids, i)
		}
	}
}
