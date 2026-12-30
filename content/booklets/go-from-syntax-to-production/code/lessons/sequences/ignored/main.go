//go:build broken

// Command ignored compiles, and drops the error of a pair.
package main

import (
	"context"
	"fmt"

	"example.com/lessons/sequences"
)

func main() {
	var archive sequences.Archive
	count := 0
	for range archive.Shifts(context.Background()) {
		count++
	}
	for s := range archive.Shifts(context.Background()) {
		fmt.Println(s)
	}
	fmt.Println(count)
}
