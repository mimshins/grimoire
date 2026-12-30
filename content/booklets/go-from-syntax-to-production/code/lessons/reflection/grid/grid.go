// Package grid turns the city's coordinates into degrees.
package grid

import "errors"

// Point is a place in meters east and north of the town hall.
type Point struct{ East, North float64 }

// Position is a place in degrees.
type Position struct{ Lat, Lng float64 }

// ErrFar means that a point is more than 20 km from the town hall.
var ErrFar = errors.New("outside the city")

// Degrees converts one point.
func (p Point) Degrees() (Position, error) {
	if !(p.East > -20000 && p.East < 20000 && p.North > -20000 && p.North < 20000) {
		return Position{}, ErrFar
	}
	return Position{Lat: 52.0907 + p.North/111195, Lng: 5.1214 + p.East/68317}, nil
}
