package values

import (
	"fmt"
	"math"
	"testing"
	"time"
)

func Example_division() {
	bonus := func(accepted, offered int) int { return accepted / offered * 2000 }

	fmt.Println(bonus(34, 40), bonus(26, 26))
	// Output: 0 2000
}

func Example_negativeDivision() {
	fmt.Println(-7/2, -7%2)

	today := 0 // Sunday
	fmt.Println((today-1)%7, (today+6)%7)
	// Output:
	// -3 -1
	// -1 6
}

func Example_divideByZero() {
	defer func() { fmt.Println(recover()) }()
	offered := 0
	fmt.Println(2000 / offered)
	// Output: runtime error: integer divide by zero
}

func Example_unsigned() {
	var free uint = 2
	fmt.Println(free - 3)
	// Output: 18446744073709551615
}

func Example_narrow() {
	order := 1048211
	fmt.Println(int16(order))
	// Output: -365
}

func Example_price() {
	price := 4.35
	fmt.Println(price*100, int(price*100))

	wrong := 0
	for cents := range 10_000 {
		if int(float64(cents)/100*100) != cents {
			wrong++
		}
	}
	fmt.Println(wrong)
	// Output:
	// 434.99999999999994 434
	// 573
}

func Example_constants() {
	const speed = 250
	var meters int = speed
	var perMinute float64 = speed
	fmt.Println(meters, perMinute/60)
	// Output: 250 4.166666666666667
}

func Example_exactConstants() {
	a, b := 0.1, 0.2
	fmt.Println(a + b)
	fmt.Println(0.1 + 0.2)
	// Output:
	// 0.30000000000000004
	// 0.3
}

func Example_quarter() {
	var share float64 = 1 / 4
	fmt.Println(share, 1/4.0)
	// Output: 0 0.25
}

type vehicle int

const (
	unknown vehicle = iota
	bike
	scooter
	car
)

func Example_iota() {
	fmt.Println(unknown, bike, scooter, car)
	// Output: 0 1 2 3
}

func Example_durations() {
	fmt.Println(time.Duration(30), 30*time.Second)

	pause := 1.5
	fmt.Println(time.Duration(pause) * time.Second)
	fmt.Println(time.Duration(pause * float64(time.Second)))
	// Output:
	// 30ns 30s
	// 1s
	// 1.5s
}

func brokenDelay(attempt int) time.Duration {
	return min(time.Second<<attempt, 5*time.Minute)
}

func delay(attempt int) time.Duration {
	return min(time.Second<<min(attempt, 9), 5*time.Minute)
}

func Example_backoff() {
	for _, attempt := range []int{0, 1, 8, 9, 33, 34, 37, 55} {
		fmt.Printf("attempt %-5d %s\n", attempt, brokenDelay(attempt))
	}
	// Output:
	// attempt 0     1s
	// attempt 1     2s
	// attempt 8     4m16s
	// attempt 9     5m0s
	// attempt 33    5m0s
	// attempt 34    -351909h41m29.709551616s
	// attempt 37    5m0s
	// attempt 55    0s
}

// The tablet goes off at 22:30. The first burst comes at 00:43:31, and the last
// pause ends at 01:23:31.
func TestBrokenDelayRunsOut(t *testing.T) {
	var waited time.Duration
	for attempt := range 1000 {
		if attempt == 34 && waited != 2*time.Hour+13*time.Minute+31*time.Second {
			t.Errorf("waited %v before the first burst", waited)
		}
		d := brokenDelay(attempt)
		if attempt >= 55 && d != 0 {
			t.Errorf("brokenDelay(%d) = %v, want 0", attempt, d)
		}
		waited += max(0, d) // time.Sleep returns at once for a negative one
	}
	if want := 2*time.Hour + 53*time.Minute + 31*time.Second; waited != want {
		t.Errorf("waited %v in all, want %v", waited, want)
	}
}

func TestDelay(t *testing.T) {
	for attempt := range 1000 {
		if d := delay(attempt); d < time.Second || d > 5*time.Minute {
			t.Errorf("delay(%d) = %v", attempt, d)
		}
	}
}

// add returns a+b, and false if the sum doesn't fit.
func add(a, b int64) (int64, bool) {
	sum := a + b
	return sum, (sum > a) == (b > 0)
}

func TestAdd(t *testing.T) {
	for _, tt := range []struct {
		a, b int64
		ok   bool
	}{
		{1, 2, true}, {5, 0, true}, {0, 0, true}, {-3, 3, true}, {-3, -4, true},
		{math.MaxInt64, 1, false}, {math.MaxInt64, 0, true},
		{math.MinInt64, -1, false}, {math.MinInt64, 0, true},
		{math.MinInt64, math.MaxInt64, true}, {math.MinInt64, math.MinInt64, false},
	} {
		if sum, ok := add(tt.a, tt.b); ok != tt.ok {
			t.Errorf("add(%d, %d) = %d, %t, want %t", tt.a, tt.b, sum, ok, tt.ok)
		}
	}
}
