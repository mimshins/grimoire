package values

import (
	"fmt"
	"strconv"
	"time"
)

func reassign(courier string)         { courier = "Aya" }
func reassignThrough(courier *string) { *courier = "Aya" }

func Example_pointers() {
	courier := "Wim"
	reassign(courier)
	fmt.Println(courier)

	reassignThrough(&courier)
	fmt.Println(courier)
	// Output:
	// Wim
	// Aya
}

type receipt struct {
	Food int64
	Tip  *int64 // nil until the customer has answered
}

func Example_newExpression() {
	silent := receipt{Food: 3850}
	stingy := receipt{Food: 3850, Tip: new(int64(0))}
	bram := receipt{Food: 3850, Tip: new(int64(500))}

	fmt.Println(silent.Tip == nil, *stingy.Tip, *bram.Tip)
	// Output: true 0 500
}

func Example_newCopies() {
	waiting := 3
	p := new(waiting)
	*p++
	fmt.Println(waiting, *p)
	// Output: 3 4
}

func fee(meters int, raining bool) int {
	switch {
	case meters > 5000:
		return 600
	case raining, meters > 2500:
		return 400
	default:
		return 250
	}
}

func Example_switch() {
	fmt.Println(fee(1900, false), fee(1900, true), fee(7000, true))
	// Output: 250 400 600
}

func Example_break() {
	reports := []string{"moving", "moving", "offline", "moving"}

	seen := 0
	for _, r := range reports {
		switch r {
		case "offline":
			break
		case "moving":
			seen++
		}
	}
	fmt.Println(seen)

	seen = 0
reading:
	for _, r := range reports {
		switch r {
		case "offline":
			break reading
		case "moving":
			seen++
		}
	}
	fmt.Println(seen)
	// Output:
	// 3
	// 2
}

func Example_ifInit() {
	for _, id := range []string{"212", "Wim"} {
		if n, err := strconv.Atoi(id); err != nil {
			fmt.Println("not a courier id:", id)
		} else {
			fmt.Println("courier", n)
		}
	}
	// Output:
	// courier 212
	// not a courier id: Wim
}

func Example_rangeSteps() {
	var ranged, counted []int
	for i := range 6 {
		ranged = append(ranged, i)
		i += 2 // changes this round's i, and the next round gets a fresh one
	}
	for i := 0; i < 6; i++ {
		counted = append(counted, i)
		i += 2
	}
	fmt.Println(ranged, counted)
	// Output: [0 1 2 3 4 5] [0 3]
}

func total(cents ...int) int {
	sum := 0
	for _, c := range cents {
		sum += c
	}
	return sum
}

func split(cents, people int) (each, rest int) {
	return cents / people, cents % people
}

func Example_functions() {
	tips := []int{500, 0, 250}
	fmt.Println(total(), total(500, 250), total(tips...))

	each, rest := split(1000, 3)
	fmt.Println(each, rest)
	// Output:
	// 0 750 750
	// 333 1
}

func tickets() func() int {
	next := 0
	return func() int {
		next++
		return next
	}
}

func Example_closure() {
	kitchen, bar := tickets(), tickets()
	fmt.Println(kitchen(), kitchen(), bar())
	// Output: 1 2 1
}

func Example_loopVariable() {
	var reminders []func()
	for _, name := range []string{"Aya", "Joost", "Wim"} {
		reminders = append(reminders, func() { fmt.Println("text", name) })
	}
	for _, send := range reminders {
		send()
	}
	// Output:
	// text Aya
	// text Joost
	// text Wim
}

func Example_deferArguments() {
	payout := func() {
		paid := 0
		defer fmt.Println("paid", paid)
		for range 61 {
			paid++
		}
	}
	payout()
	// Output: paid 0
}

func Example_deferClosure() {
	payout := func() {
		paid := 0
		defer func() { fmt.Println("paid", paid) }()
		for range 61 {
			paid++
		}
	}
	payout()
	// Output: paid 61
}

func Example_deferOrder() {
	closeUp := func() {
		defer fmt.Println("lock the door")
		defer fmt.Println("switch off the oven")
		fmt.Println("last order out")
	}
	closeUp()
	// Output:
	// last order out
	// switch off the oven
	// lock the door
}

func Example_deferResult() {
	pay := func() (cents int) {
		defer func() { cents += 500 }()
		return 3850
	}
	fmt.Println(pay())
	// Output: 4350
}

func quietest() (string, error) { return "south", nil }

func zoneFor(crowded bool) (string, error) {
	zone := "north"
	if crowded {
		zone, err := quietest()
		if err != nil {
			return "", err
		}
		fmt.Println("moving to", zone)
	}
	return zone, nil
}

func Example_shadow() {
	zone, _ := zoneFor(true)
	fmt.Println("sent to", zone)
	// Output:
	// moving to south
	// sent to north
}

func Example_universe() {
	true := false
	fmt.Println(true)
	// Output: false
}

func Example_minMaxClear() {
	fmt.Println(min(3, 1, 2), max(0, -40), min("Wim", "Aya"))

	tips := map[string]int{"Wim": 500}
	recent := []int{4, 8, 15}
	clear(tips)
	clear(recent)
	fmt.Println(tips, recent)
	// Output:
	// 1 0 Aya
	// map[] [0 0 0]
}

func must[T any](v T, err error) T {
	if err != nil {
		panic(err)
	}
	return v
}

func Example_nextWeek() {
	city, err := time.LoadLocation("Europe/Berlin")
	if err != nil {
		fmt.Println(err)
		return
	}
	shift := time.Date(2027, time.March, 21, 17, 0, 0, 0, city)

	fmt.Println(shift.Add(7 * 24 * time.Hour))
	fmt.Println(shift.AddDate(0, 0, 7))
	fmt.Println(shift.UTC().AddDate(0, 0, 7).In(city))
	// Output:
	// 2027-03-28 18:00:00 +0200 CEST
	// 2027-03-28 17:00:00 +0200 CEST
	// 2027-03-28 18:00:00 +0200 CEST
}

func Example_dayLength() {
	city := must(time.LoadLocation("Europe/Berlin"))
	sunday := time.Date(2027, time.March, 28, 0, 0, 0, 0, city)
	fmt.Println(sunday.AddDate(0, 0, 1).Sub(sunday))
	// Output: 23h0m0s
}

func Example_months() {
	end := time.Date(2027, time.January, 31, 0, 0, 0, 0, time.UTC)
	fmt.Println(end.AddDate(0, 1, 0).Format(time.DateOnly))
	// Output: 2027-03-03
}

func Example_equalTimes() {
	city := must(time.LoadLocation("Europe/Berlin"))
	ordered := time.Date(2027, time.January, 12, 18, 40, 0, 0, time.UTC)
	local := ordered.In(city)

	fmt.Println(local)
	fmt.Println(ordered == local, ordered.Equal(local))
	// Output:
	// 2027-01-12 19:40:00 +0100 CET
	// false true
}

func Example_layout() {
	ordered := time.Date(2027, time.January, 12, 18, 40, 0, 0, time.UTC)
	fmt.Println(ordered.Format("2006-01-02 15:04"))
	fmt.Println(ordered.Format("YYYY-MM-DD hh:mm"))
	// Output:
	// 2027-01-12 18:40
	// YYYY-MM-DD hh:mm
}

func Example_zeroTime() {
	var accepted time.Time
	fmt.Println(accepted, accepted.IsZero())
	fmt.Println(time.Since(accepted))
	// Output:
	// 0001-01-01 00:00:00 +0000 UTC true
	// 2562047h47m16.854775807s
}

func Example_zeroValues() {
	var (
		meters  int
		rating  float64
		name    string
		onDuty  bool
		order   *int
		started time.Time
	)
	fmt.Printf("%v %v %q %v %v %v\n", meters, rating, name, onDuty, order, started.IsZero())
	// Output: 0 0 "" false <nil> true
}
