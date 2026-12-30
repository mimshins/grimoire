//go:build broken

package main

import "time"

type shift struct{ ended time.Time }

func (s *shift) End(at time.Time) { s.ended = at }

type ender interface{ End(at time.Time) }

func main() {
	shifts := map[string]shift{"Joost": {}}
	shifts["Joost"].End(time.Now())

	var e ender = shift{}
	e.End(time.Now())
}
