// Command shapes calls one generic function with five types, so that you can
// count how many copies the compiler made of it.
package main

import "fmt"

type (
	orderID   int64
	courierID int64
	order     struct{ dish string }
	courier   struct{ name string }
)

//go:noinline
func last[T any](list []T) T { return list[len(list)-1] }

func main() {
	fmt.Println(
		last([]orderID{1048210, 1048211}),
		last([]courierID{305, 212}),
		last([]string{"north", "harbor"}),
		last([]*order{{"pide"}, {"kunefe"}}).dish,
		last([]*courier{{"Aya"}, {"Wim"}}).name,
	)
}
