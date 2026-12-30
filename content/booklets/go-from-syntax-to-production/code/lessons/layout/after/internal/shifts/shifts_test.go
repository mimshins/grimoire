package shifts_test

import (
	"fmt"

	"example.com/lessons/layout/after/internal/geo"
	"example.com/lessons/layout/after/internal/offers"
	"example.com/lessons/layout/after/internal/shifts"
)

func ExampleShifts_End() {
	restaurant := geo.Point{Lat: 52.0907, Lon: 5.1214}

	var book offers.Book
	evening := shifts.New(&book)
	evening.Start("Wim", geo.Point{Lat: 52.0932, Lon: 5.1190})
	evening.Start("Aya", geo.Point{Lat: 52.0871, Lon: 5.1262})
	evening.Start("Joost", geo.Point{Lat: 52.1200, Lon: 5.0700})

	book.Open(1047630, restaurant, evening)
	for _, o := range book.Pending() {
		fmt.Println(o)
	}
	evening.End("Wim")
	fmt.Println(len(book.Pending()), "left")
	// Output:
	// order 1047630, offered to Wim, 323 m away
	// order 1047630, offered to Aya, 517 m away
	// 1 left
}
