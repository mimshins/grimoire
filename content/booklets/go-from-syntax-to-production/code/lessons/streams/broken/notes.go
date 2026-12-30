//go:build broken

// Package broken holds code that compiles and is wrong.
package broken

import (
	"bufio"
	"io"
)

func countNotes(r io.Reader) int {
	n := 0
	in := bufio.NewScanner(r)
	for in.Scan() {
		n++
	}
	return n
}
