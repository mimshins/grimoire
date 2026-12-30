//go:build broken

// Command star wraps a pointer to an error type that is a value.
package main

import (
	"errors"
	"fmt"
)

type lateError struct{ minutes int }

func (e lateError) Error() string {
	return fmt.Sprintf("%d minutes late", e.minutes)
}

func deliver() error {
	return fmt.Errorf("deliver: %w", &lateError{minutes: 12})
}

func main() {
	err := deliver()
	late, ok := errors.AsType[lateError](err)
	fmt.Println(err)
	fmt.Println(late.minutes, ok)
}
