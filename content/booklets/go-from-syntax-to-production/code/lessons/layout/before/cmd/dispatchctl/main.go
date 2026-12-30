//go:build broken

// Command dispatchctl measures the way between two points.
package main

import (
	"fmt"
	"log"
	"os"

	"example.com/lessons/layout/before/utils"
)

func main() {
	if len(os.Args) != 3 {
		log.Fatal("usage: dispatchctl lat,lon lat,lon")
	}
	lat, lon, err := utils.ParsePoint(os.Args[1])
	if err != nil {
		log.Fatal(err)
	}
	toLat, toLon, err := utils.ParsePoint(os.Args[2])
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(utils.Meters(lat, lon, toLat, toLon), "m")
}
