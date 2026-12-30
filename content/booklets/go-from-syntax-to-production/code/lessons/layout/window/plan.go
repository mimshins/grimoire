//go:build broken

// Package window plans when an order should reach the customer.
package window

import "time"

// Late reports whether t is after the promised window.
func Late(w Window, t time.Time) bool { return t.After(w.To) }
