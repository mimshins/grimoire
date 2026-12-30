// Command byhand wires two services with nothing but function calls.
package main

import (
	"fmt"
	"log"

	"example.com/libs/wiring/service"
)

func wire(limits service.Limits) (*service.Offers, error) {
	now := service.NewClock()
	shifts := service.NewShifts(now)
	return service.NewOffers(shifts, now, limits)
}

func main() {
	offers, err := wire(service.Limits{Couriers: 2})
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(offers.Next())
}
