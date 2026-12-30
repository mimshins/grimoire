//go:build broken

package main

import "fmt"

func quietest() (string, error) { return "south", nil }

func main() {
	zone := "north"
	if crowded := true; crowded {
		zone, err := quietest()
		if err != nil {
			return
		}
	}
	fmt.Println(zone)
}
