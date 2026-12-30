// Command kiosk is the tablet on a restaurant's counter.
package main

import (
	"fmt"

	"example.com/zones"
)

//go:generate go tool stringer -type=state

type state int

const (
	unknown state = iota
	cooking
	ready
)

func main() {
	fmt.Println(ready, "in the", zones.North.Name)
	fmt.Println("to the south:", zones.Apart(zones.North, zones.South))
}
