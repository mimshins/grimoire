package main

import "strings"

// releases is everything on the shelf. The versions differ in small ways that
// the chapter uses.
var releases = []release{
	{"example.com/units", "v1.1.0", "2026-03-02", mod("module example.com/units"), unitsPoint},
	{"example.com/units", "v1.2.0", "2026-05-11", mod("module example.com/units"), unitsComma},
	{"example.com/units", "v1.3.0", "2026-11-16", mod("module example.com/units"), unitsPoint},

	{"example.com/geo", "v1.3.0", "2026-06-01",
		mod("module example.com/geo", "example.com/units v1.2.0"), geoSource},
	{"example.com/geo", "v1.4.0", "2026-08-24",
		mod("module example.com/geo", "example.com/units v1.1.0"), geoSource},
	{"example.com/geo", "v1.5.0", "2026-10-05",
		mod("module example.com/geo", "example.com/units v1.1.0"), geoSwapped},
	{"example.com/geo", "v1.5.1", "2026-10-06",
		mod("module example.com/geo\n\nretract v1.5.0 // Mixes up latitude and longitude.",
			"example.com/units v1.1.0"), geoSource},

	// A fork: another place, with the go.mod of the original.
	{"example.com/kofi/geo", "v1.4.1", "2027-01-08",
		mod("module example.com/geo", "example.com/units v1.1.0"), geoRounded},

	{"example.com/zones", "v1.1.0", "2026-06-15",
		mod("module example.com/zones", "example.com/geo v1.3.0", "example.com/units v1.2.0 // indirect"),
		zonesSource},
	{"example.com/zones", "v1.2.0", "2026-12-01",
		mod("// Deprecated: the zones now come with example.com/citymap.\nmodule example.com/zones",
			"example.com/geo v1.4.0", "example.com/units v1.1.0 // indirect"),
		zonesSource},

	{"example.com/eta", "v1.2.0", "2026-09-07",
		mod("module example.com/eta", "example.com/geo v1.4.0", "example.com/units v1.1.0 // indirect"),
		etaSource},
}

const unitsPoint = `// Package units formats quantities for people.
package units

import "fmt"

// Kilometers formats a distance given in meters.
func Kilometers(meters int) string {
	return fmt.Sprintf("%.1f km", float64(meters)/1000)
}
`

const unitsComma = `// Package units formats quantities for people.
package units

import (
	"fmt"
	"strings"
)

// Kilometers formats a distance given in meters, with a decimal comma.
func Kilometers(meters int) string {
	return strings.Replace(fmt.Sprintf("%.1f km", float64(meters)/1000), ".", ",", 1)
}
`

const geoSource = `// Package geo measures distances in a city.
package geo

import (
	"math"

	"example.com/units"
)

// Point is a place on the map, in degrees.
type Point struct{ Lat, Lng float64 }

const metersPerDegree = 111_195

// Meters returns the distance between two points as the crow flies. It treats
// the city as flat, which cities forgive.
func Meters(a, b Point) int {
	north := (b.Lat - a.Lat) * metersPerDegree
	east := (b.Lng - a.Lng) * metersPerDegree * math.Cos(a.Lat*math.Pi/180)
	return int(math.Hypot(north, east))
}

// Distance returns the distance between two points as text.
func Distance(a, b Point) string { return units.Kilometers(Meters(a, b)) }
`

const zonesSource = `// Package zones knows the parts of the city.
package zones

import "example.com/geo"

// Zone is a part of the city.
type Zone struct {
	Name   string
	Center geo.Point
}

// The two halves of the city.
var (
	North = Zone{"north", geo.Point{Lat: 52.1010, Lng: 5.1180}}
	South = Zone{"south", geo.Point{Lat: 52.0850, Lng: 5.1240}}
)

// Apart returns the distance between the centers of two zones as text.
func Apart(a, b Zone) string { return geo.Distance(a.Center, b.Center) }
`

const etaSource = `// Package eta says how long a courier needs.
package eta

import (
	"fmt"

	"example.com/geo"
)

const metersPerMinute = 250

// Between describes the ride from a to b.
func Between(a, b geo.Point) string {
	minutes := (geo.Meters(a, b) + metersPerMinute - 1) / metersPerMinute
	return fmt.Sprintf("%s, %d min", geo.Distance(a, b), minutes)
}
`

var (
	// geoSwapped is the release that got retracted.
	geoSwapped = strings.NewReplacer(
		"b.Lat - a.Lat", "b.Lng - a.Lng",
		"b.Lng - a.Lng", "b.Lat - a.Lat",
	).Replace(geoSource)
	// geoRounded rounds to the nearest meter, where the original cuts off.
	geoRounded = strings.Replace(geoSource, "int(math.Hypot(north, east))",
		"int(math.Round(math.Hypot(north, east)))", 1)
)
