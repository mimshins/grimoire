// Package geo is the little geography every module of Dispatch shares.
package geo

import "math"

// Point is a place on the map.
type Point struct {
	Lat float64 `json:"lat"`
	Lng float64 `json:"lng"`
}

// Valid reports whether p is on the globe.
func (p Point) Valid() bool {
	return p.Lat >= -90 && p.Lat <= 90 && p.Lng >= -180 && p.Lng <= 180
}

// Meters is the distance between two points, flat-earth style, which is good to
// a fraction of a percent inside one city.
func Meters(a, b Point) int {
	const perDegree = 111_195
	north := (b.Lat - a.Lat) * perDegree
	east := (b.Lng - a.Lng) * perDegree * math.Cos((a.Lat+b.Lat)/2*math.Pi/180)
	return int(math.Round(math.Hypot(north, east)))
}
