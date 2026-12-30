// Command withwire runs the wiring that Wire generated from wire.go.
package main

import (
	"fmt"
	"log"

	"example.com/libs/wiring/service"
)

func main() {
	offers, err := wireOffers(service.Limits{Couriers: 2})
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(offers.Next())
}
