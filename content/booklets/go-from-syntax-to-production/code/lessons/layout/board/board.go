//go:build broken

// Package board fills the screen in the dispatch room. Chapter 7 prints line
// numbers from this file.
package board

import (
	"encoding/json"
	"io"
	"strings"
)

// State says what became of an offer.
type State int

// The states of an offer.
const (
	Open State = iota
	Accepted
	Expired
	Withdrawn
)

var words = map[State]string{Open: "open", Accepted: "accepted", Expired: "expired"}

// Color returns the color of a row.
func Color(s State) string {
	switch s {
	case Open:
		return "yellow"
	case Accepted:
		return "green"
	case Expired:
		return "red"
	}
	return ""
}

// Row returns one row as JSON.
func Row(courier string, s State) ([]byte, error) {
	return json.Marshal([]string{courier, words[s], Color(s)})
}

// Export writes all rows at the end of the evening.
func Export(w io.Writer, rows []string) error {
	text := strings.Join(rows, "\n")
	rows = nil // so that the garbage collector can have them
	_, err := io.WriteString(w, text)
	return err
}
