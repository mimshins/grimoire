// Command friday prints how far it is from Quiet Table 1644 to Bram's door.
package main

import (
	"fmt"

	"example.com/geo"
)

func main() {
	kitchen := geo.Point{Lat: 52.0907, Lng: 5.1214}
	door := geo.Point{Lat: 52.0981, Lng: 5.1396}
	fmt.Println(geo.Distance(kitchen, door))
}
