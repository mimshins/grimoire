// Package tally counts the position reports of each courier, in a file with one
// name per line.
package tally

import (
	"bufio"
	"io"
	"unsafe"
)

// Plain copies every name into a string of its own.
func Plain(r io.Reader) (map[string]int, error) {
	counts := map[string]int{}
	lines := bufio.NewScanner(r)
	for lines.Scan() {
		counts[string(lines.Bytes())]++
	}
	return counts, lines.Err()
}

// Clever saves the copies, and returns nonsense for a long file.
func Clever(r io.Reader) (map[string]int, error) {
	counts := map[string]int{}
	lines := bufio.NewScanner(r)
	for lines.Scan() {
		b := lines.Bytes()
		counts[unsafe.String(unsafe.SliceData(b), len(b))]++
	}
	return counts, lines.Err()
}

// Sound copies a name only when it sees it for the first time.
func Sound(r io.Reader) (map[string]*int, error) {
	counts := map[string]*int{}
	lines := bufio.NewScanner(r)
	for lines.Scan() {
		n := counts[string(lines.Bytes())]
		if n == nil {
			n = new(int)
			counts[lines.Text()] = n
		}
		*n++
	}
	return counts, lines.Err()
}
