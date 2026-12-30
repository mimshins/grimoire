// Command bonus prints what couriers earn on top for accepting offers.
package main

import "fmt"

const maxBonus = 2000 // in cents

// bonus grows with the share of offers that a courier accepted.
func bonus(accepted, offered int) int {
	if offered == 0 {
		return 0
	}
	return accepted * maxBonus / offered
}

func main() {
	fmt.Println("Wim", bonus(34, 40))
	fmt.Println("Aya", bonus(26, 26))
	fmt.Println("Joost", bonus(0, 0))
}
