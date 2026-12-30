//go:build broken

// Command forgotten does not compile, because it never asks for the error.
package main

import (
	"context"
	"fmt"

	"example.com/lessons/sequences"
)

func main() {
	var archive sequences.Archive
	shifts, failed := archive.ShiftsThenErr(context.Background())
	for s := range shifts {
		fmt.Println(s)
	}
}
