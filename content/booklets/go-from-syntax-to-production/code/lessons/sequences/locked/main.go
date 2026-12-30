//go:build broken

// Command locked signs a courier off while it holds the lock of the board.
package main

import (
	"time"

	"example.com/lessons/sequences"
)

func main() {
	var board sequences.Board
	board.SignOn("Wim", time.Now().Add(-13*time.Hour))
	for name, since := range board.LockedAll() {
		if time.Since(since) > 12*time.Hour {
			board.SignOff(name)
		}
	}
}
