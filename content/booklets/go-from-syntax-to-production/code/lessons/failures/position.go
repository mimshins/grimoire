package failures

import (
	"fmt"
	"math"
	"strconv"
	"strings"
)

// Position is a place on the map, in degrees.
type Position struct{ Lat, Lon float64 }

// ParsePosition reads a report such as "52.0907;5.1214".
func ParsePosition(report string) (Position, error) {
	lat, lon, ok := strings.Cut(report, ";")
	if !ok {
		return Position{}, fmt.Errorf("no semicolon in %q", report)
	}
	var p Position
	var err error
	if p.Lat, err = strconv.ParseFloat(lat, 64); err != nil {
		return Position{}, fmt.Errorf("bad latitude %q", lat)
	}
	if p.Lon, err = strconv.ParseFloat(lon, 64); err != nil {
		return Position{}, fmt.Errorf("bad longitude %q", lon)
	}
	return p, nil
}

// Meters returns the distance from p to q as the crow flies.
func (p Position) Meters(q Position) int {
	const earth, rad = 6_371_000, math.Pi / 180
	dLat, dLon := (q.Lat-p.Lat)*rad, (q.Lon-p.Lon)*rad
	h := math.Pow(math.Sin(dLat/2), 2) +
		math.Cos(p.Lat*rad)*math.Cos(q.Lat*rad)*math.Pow(math.Sin(dLon/2), 2)
	return int(2 * earth * math.Asin(math.Sqrt(h)))
}
