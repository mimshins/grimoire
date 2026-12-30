// Package geo measures distances inside one city.
//
// It treats the ground as flat. That is wrong by up to twenty meters over five
// kilometers, and by a lot between cities.
package geo

import (
	"fmt"
	"math"
	"strconv"
	"strings"
)

// Point is a position in degrees. The zero Point is in the sea near Ghana.
type Point struct{ Lat, Lon float64 }

// Parse reads a [Point] written as "lat,lon", such as "52.0907,5.1214".
func Parse(s string) (Point, error) {
	lat, lon, ok := strings.Cut(s, ",")
	if !ok {
		return Point{}, fmt.Errorf("point %q: want lat,lon", s)
	}
	var p Point
	var err error
	if p.Lat, err = strconv.ParseFloat(lat, 64); err != nil {
		return Point{}, fmt.Errorf("latitude of %q: %w", s, err)
	}
	if p.Lon, err = strconv.ParseFloat(lon, 64); err != nil {
		return Point{}, fmt.Errorf("longitude of %q: %w", s, err)
	}
	return p, nil
}

// Meters returns the distance from a to b in a straight line, rounded to the
// nearest meter.
func Meters(a, b Point) int {
	const perDegree = 111_195
	north := (b.Lat - a.Lat) * perDegree
	east := (b.Lon - a.Lon) * perDegree * math.Cos(a.Lat*math.Pi/180)
	return int(math.Round(math.Hypot(north, east)))
}
