//go:build broken

// Command value asks for an error type that is only an error as a pointer.
package main

import (
	"errors"
	"fmt"

	"example.com/lessons/failures"
)

func main() {
	err := failures.NewOffers(3000).Accept(1030571, 212, 4100)
	far, ok := errors.AsType[failures.TooFarError](err)
	fmt.Println(far, ok)
}
