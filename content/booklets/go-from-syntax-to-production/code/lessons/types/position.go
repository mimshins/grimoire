package types

import (
	"fmt"
	"time"
)

// Position is a place on the map, in degrees.
type Position struct {
	Lat float64 `json:"lat"`
	Lng float64 `json:"lng"`
}

// String returns the position the way a map's search field takes it.
func (p Position) String() string { return fmt.Sprintf("%.4f,%.4f", p.Lat, p.Lng) }

// Report is one message from a courier's phone.
type Report struct {
	Position
	Courier int
	At      time.Time
}
