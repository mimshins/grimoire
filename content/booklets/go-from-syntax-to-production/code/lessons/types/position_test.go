package types

import (
	"fmt"
	"time"
)

func Example_literals() {
	wim := Position{Lat: 52.0907, Lng: 5.1214}
	fmt.Println(wim)
	var nowhere Position
	fmt.Println(nowhere, nowhere == Position{})
	// Output:
	// 52.0907,5.1214
	// 0.0000,0.0000 true
}

func Example_nestedKeys() {
	r := Report{Lat: 52.0907, Lng: 5.1214, Courier: 212}
	fmt.Println(r.Lat, r.Position.Lat, r.Courier)
	// Output: 52.0907 52.0907 212
}

func Example_promotedString() {
	r := Report{Lat: 52.0907, Lng: 5.1214, Courier: 212}
	fmt.Println(r)
	fmt.Printf("%+v\n", r)
	// Output:
	// 52.0907,5.1214
	// 52.0907,5.1214
}

func Example_equalTimes() {
	utc := time.Date(2027, 1, 12, 18, 40, 0, 0, time.UTC)
	local := utc.In(time.FixedZone("CET", 3600))
	a := Report{Courier: 212, At: utc}
	b := Report{Courier: 212, At: local}
	fmt.Println(a == b, a.At.Equal(b.At))
	// Output: false true
}

func Example_microseconds() {
	sent := time.Date(2027, 1, 12, 18, 40, 0, 123456789, time.UTC)
	stored := sent.Truncate(time.Microsecond)
	fmt.Println(sent.Equal(stored), stored.Equal(stored.Truncate(time.Microsecond)))
	// Output: false true
}

func Example_uncomparable() {
	defer func() { fmt.Println(recover()) }()
	var a, b any = []int{1}, []int{1}
	fmt.Println(a == b)
	// Output: runtime error: comparing uncomparable type []int
}
