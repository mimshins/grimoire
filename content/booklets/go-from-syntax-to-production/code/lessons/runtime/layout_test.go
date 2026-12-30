package inside

import (
	"fmt"
	"testing"
	"unsafe"
)

func Example_sizeClasses() {
	for _, n := range []int{1, 9, 33, 48, 49, 1025, 32769} {
		got := append([]byte(nil), make([]byte, n)...)
		fmt.Println(n, "takes", cap(got))
	}
	// Output:
	// 1 takes 8
	// 9 takes 16
	// 33 takes 48
	// 48 takes 48
	// 49 takes 64
	// 1025 takes 1152
	// 32769 takes 40960
}

func Example_words() {
	fmt.Println("string   ", unsafe.Sizeof(""))
	fmt.Println("slice    ", unsafe.Sizeof([]string{}))
	fmt.Println("interface", unsafe.Sizeof(any(nil)))
	fmt.Println("map      ", unsafe.Sizeof(map[string]int{}))
	// Output:
	// string    16
	// slice     24
	// interface 16
	// map       8
}

func Example_padding() {
	type loose struct {
		busy   bool
		meters int64
		paused bool
	}
	type tight struct {
		meters int64
		busy   bool
		paused bool
	}
	fmt.Println(unsafe.Sizeof(loose{true, 1900, false}), unsafe.Sizeof(tight{1900, true, false}))
	// Output: 24 16
}

var sink any

func TestBoxing(t *testing.T) {
	for _, c := range []struct {
		n    int
		want float64
	}{{0, 0}, {255, 0}, {256, 1}, {1048211, 1}} {
		if got := testing.AllocsPerRun(100, func() { sink = c.n }); got != c.want {
			t.Errorf("storing %d in an interface: %v allocations, want %v", c.n, got, c.want)
		}
	}
	wim := &struct{ id int }{212}
	if got := testing.AllocsPerRun(100, func() { sink = wim }); got != 0 {
		t.Errorf("storing a pointer in an interface: %v allocations, want 0", got)
	}
}
