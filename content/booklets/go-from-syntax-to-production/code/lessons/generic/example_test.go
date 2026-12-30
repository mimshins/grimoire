package generic

import (
	"cmp"
	"fmt"
	"maps"
	"math/rand/v2"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"
)

func Example_contains() {
	fmt.Println(Contains([]int{305, 212}, 212))
	fmt.Println(Contains([]string{"north", "harbor"}, "old town"))
	fmt.Println(slices.Contains([]int{305, 212}, 212))
	// Output:
	// true
	// false
	// true
}

func Example_sum() {
	legs := []Meters{1900, 300}
	fmt.Printf("%v %T\n", Sum(legs), Sum(legs))
	// Output: 2200 generic.Meters
}

func Example_comparablePanic() {
	defer func() { fmt.Println(recover()) }()

	seen := []any{"north", 212, []string{"Wim"}}
	fmt.Println(Contains(seen, any(212)))
	fmt.Println(Contains(seen, any([]string{"Wim"})))
	// Output:
	// true
	// runtime error: comparing uncomparable type []string
}

// Largest returns the larger of two values.
func Largest[T cmp.Ordered](a, b T) T { return max(a, b) }

func Example_inference() {
	fmt.Println(Largest[float64](1, 2.5))
	fmt.Println(Largest(1, 2.5))

	id, err := ParseID[Courier]("212")
	fmt.Println(id, err)

	_, err = ParseID[Courier]("Wim")
	fmt.Println(err)
	// Output:
	// 2.5
	// 2.5
	// 212 <nil>
	// reading an ID: strconv.ParseInt: parsing "Wim": invalid syntax
}

func Example_functionValue() {
	zones := []string{"north", "harbor"}
	slices.SortFunc(zones, cmp.Compare)
	fmt.Println(zones)

	var pick func(a, b int) int = Largest
	picks := []func(a, b int) int{Largest}
	fmt.Println(pick(3, 7), picks[0](3, 7))
	// Output:
	// [harbor north]
	// 7 7
}

// Route holds the lengths of the legs of a trip.
type Route []Meters

// Length returns the total distance.
func (r Route) Length() Meters { return Sum(r) }

func withoutZero[E Integer](legs []E) []E {
	var kept []E
	for _, leg := range legs {
		if leg != 0 {
			kept = append(kept, leg)
		}
	}
	return kept
}

func withoutZeroKeepingType[S ~[]E, E Integer](legs S) S {
	return S(withoutZero(legs))
}

func Example_sliceType() {
	route := Route{1900, 0, 300}
	plain := withoutZero(route)
	clean := withoutZeroKeepingType(route)
	fmt.Printf("%T %v\n", plain, plain)
	fmt.Printf("%T %v\n", clean, clean)
	fmt.Println(clean.Length())
	// Output:
	// []generic.Meters [1900 300]
	// generic.Route [1900 300]
	// 2200
}

func at(hour, minute, second int) time.Time {
	return time.Date(2027, time.January, 12, hour, minute, second, 0, time.UTC)
}

func Example_fresh() {
	wim := NewFresh("on the bridge", at(18, 40, 30))
	fmt.Println(wim.At(at(18, 40, 10)))

	place, ok := wim.At(at(18, 41, 0))
	fmt.Printf("%q %v\n", place, ok)

	var never Fresh[int]
	fmt.Println(never.At(at(18, 40, 0)))
	// Output:
	// on the bridge true
	// "" false
	// 0 false
}

func Example_alias() {
	tips := PerCourier[int]{212: 500, 305: 0}
	fmt.Printf("%T\n", tips)
	fmt.Println(slices.Sorted(maps.Keys(tips)))
	// Output:
	// map[generic.ID[example.com/lessons/generic.Courier]]int
	// [212 305]
}

func Example_randN() {
	r := rand.New(rand.NewPCG(1, 2))
	jitter := r.N(5 * time.Second)
	fmt.Printf("%T %v\n", jitter, jitter < 5*time.Second)
	// Output: time.Duration true
}

func Example_decode() {
	event := Event{Kind: "offer.accepted", Body: []byte(`{"order":1048211,"courier":212}`)}

	accepted, err := event.Decode[Accepted]()
	fmt.Println(accepted.Order, accepted.Courier, err)

	again, err := DecodeMessage[Accepted](event)
	fmt.Println(again == accepted, err)

	decode := Event.Decode[Accepted]
	third, err := decode(event)
	fmt.Println(third == accepted, err)
	// Output:
	// 1048211 212 <nil>
	// true <nil>
	// true <nil>
}

func Example_reflect() {
	event := reflect.TypeFor[Event]()
	for method := range event.Methods() {
		fmt.Println(method.Name)
	}
	// Output: Payload
}

func TestDecodeError(t *testing.T) {
	_, err := Event{Kind: "offer.accepted", Body: []byte(`{"order":"soon"}`)}.Decode[Accepted]()
	if err == nil || !strings.Contains(err.Error(), "decoding the body of offer.accepted") {
		t.Errorf("Decode() error = %v", err)
	}
}

func Example_earliest() {
	fmt.Println(Earliest(at(18, 41, 0), at(18, 40, 30), at(18, 55, 0)).Format(time.TimeOnly))
	fmt.Println(slices.MinFunc([]time.Time{at(18, 41, 0), at(18, 40, 30)}, time.Time.Compare).Format(time.TimeOnly))
	// Output:
	// 18:40:30
	// 18:40:30
}

func Example_id() {
	var order OrderID = 1048211
	fmt.Println(order)
	fmt.Printf("%T\n", order)
	// Output:
	// 1048211
	// generic.ID[example.com/lessons/generic.Order]
}

func Example_describe() {
	fmt.Println(Describe(OrderID(1048211)), Describe(Meters(300)), Describe("Wim"))
	// Output: order 1048211 300 m ?
}

func TestParseID(t *testing.T) {
	for _, tt := range []struct {
		in   string
		want CourierID
		ok   bool
	}{{"212", 212, true}, {"0", 0, false}, {"-212", 0, false}, {"Wim", 0, false}, {"", 0, false}} {
		got, err := ParseID[Courier](tt.in)
		if got != tt.want || (err == nil) != tt.ok {
			t.Errorf("ParseID(%q) = %v, %v", tt.in, got, err)
		}
	}
}

func Example_index() {
	at := func(hour, minute, second int) time.Time {
		return time.Date(2026, time.November, 10, hour, minute, second, 0, time.UTC)
	}
	open := NewIndexFunc[time.Time, OrderID](time.Time.Compare)
	open.Add(at(18, 40, 45), 1026011)
	open.Add(at(18, 40, 20), 1026007)
	open.Add(at(18, 41, 10), 1026013)
	open.Add(at(18, 40, 45), 1026012)

	fmt.Println(open.TakeUpTo(at(18, 40, 45)))
	fmt.Println(open.TakeUpTo(at(18, 40, 45)), open.Len())
	// Output:
	// [1026007 1026011 1026012]
	// [] 1
}

func Example_near() {
	near := NewIndex[Meters, string]()
	near.Add(700, "Joost")
	near.Add(400, "Aya")
	near.Add(1900, "Wim")
	fmt.Println(near.TakeUpTo(1000))
	// Output: [Aya Joost]
}

func TestIndexKeepsOrder(t *testing.T) {
	const n = 500
	r := rand.New(rand.NewPCG(1, 2))
	x := NewIndex[int, int]()
	type pair struct{ key, value int }
	var want []pair
	for i := range n {
		key := r.N(50)
		x.Add(key, i)
		want = append(want, pair{key, i})
	}
	slices.SortStableFunc(want, func(a, b pair) int { return cmp.Compare(a.key, b.key) })
	for limit := -1; limit <= 50; limit++ {
		var values []int
		for len(want) > 0 && want[0].key <= limit {
			values = append(values, want[0].value)
			want = want[1:]
		}
		if got := x.TakeUpTo(limit); !slices.Equal(got, values) {
			t.Fatalf("TakeUpTo(%d) = %v, want %v", limit, got, values)
		}
	}
	if _, _, ok := x.First(); ok || x.Len() != 0 {
		t.Errorf("%d values left in the index", x.Len())
	}
}

func TestZeroIndexPanicsOnSecondAdd(t *testing.T) {
	var x Index[int, string]
	x.Add(1, "first")
	defer func() {
		if recover() == nil {
			t.Error("the second Add didn't panic")
		}
	}()
	x.Add(2, "second")
}
