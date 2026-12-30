//go:build broken

// Package fixer shows a fix that go fix gets wrong for encoding/json/v2.
package fixer

import "encoding/json/v2"

// Note is what a customer wrote for the courier.
type Note struct {
	Text string `json:"text,omitempty"`
}

// Stop is one address on a courier's route.
type Stop struct {
	Street string `json:"street"`
	Note   Note   `json:"note,omitempty"`
}

// Encode returns s as JSON.
func Encode(s Stop) (string, error) {
	out, err := json.Marshal(s)
	return string(out), err
}
