//go:build broken

package main

import (
	"fmt"

	"example.com/lessons/types"
)

type reading struct {
	Battery int `json:battery`
	Speed   int `jsno:"speed"`
}

func main() {
	fmt.Println(types.Position{5.1214, 52.0907}, reading{80, 4})
}
