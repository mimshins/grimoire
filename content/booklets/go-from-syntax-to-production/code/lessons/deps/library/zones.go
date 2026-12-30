// Package zones names the parts of the city.
package zones

//go:generate go tool -modfile=tools/go.mod stringer -type=Zone

// Zone is a part of the city that couriers sign up for.
type Zone int

// The zones, from the top of the map down. The zero value is no zone at all.
const (
	Unknown Zone = iota
	North
	Center
	South
)
