// Command app prints how many couriers the city needs tonight.
package main

import (
	"fmt"

	"example.com/staffing"
)

func main() {
	total := 0
	for _, couriers := range staffing.Couriers() {
		total += couriers
	}
	fmt.Println(total, "couriers tonight")
}
