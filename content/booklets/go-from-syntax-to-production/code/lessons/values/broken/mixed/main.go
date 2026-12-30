//go:build broken

package main

import "fmt"

func main() {
	meters, minutes := 1900, 7.5
	fmt.Println(meters / minutes)
}
