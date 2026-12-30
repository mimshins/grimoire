package profiling

import (
	"math"
	"math/rand/v2"
	"time"
)

// Corner is one corner of a zone, as the city's survey delivers it.
type Corner struct {
	Point
	Street   string
	Surveyed time.Time
}

// Survey makes up the borders of 40 zones with 200 corners each.
func Survey() [][]Corner {
	random := rand.New(rand.NewPCG(40, 200))
	surveyed := time.Date(2024, 5, 1, 0, 0, 0, 0, time.UTC)
	zones := make([][]Corner, 0, 40)
	for row := range 5 {
		for column := range 8 {
			center := Point{52.05 + 0.02*float64(row), 5.05 + 0.02*float64(column)}
			corners := make([]Corner, 200)
			for i := range corners {
				angle := 2 * math.Pi * float64(i) / float64(len(corners))
				radius := 0.011 + 0.001*random.Float64()
				corners[i] = Corner{
					Point: Point{
						center.Lat + radius*math.Sin(angle),
						center.Lng + radius*math.Cos(angle),
					},
					Street:   "Canal Street",
					Surveyed: surveyed,
				}
			}
			zones = append(zones, corners)
		}
	}
	return zones
}

// crosses reports whether a line from p to the east meets the edge from a to b.
func crosses(p, a, b Point) bool {
	return (a.Lat > p.Lat) != (b.Lat > p.Lat) &&
		p.Lng < (b.Lng-a.Lng)*(p.Lat-a.Lat)/(b.Lat-a.Lat)+a.Lng
}

// The first two versions take a pointer.

type coverer interface{ covers(p *Point) bool }

func findCoverer(areas []coverer, p Point) int {
	for i, area := range areas {
		if area.covers(&p) {
			return i
		}
	}
	return -1
}

type zoneV1 struct{ corners []Corner }

func (z *zoneV1) covers(p *Point) bool { return countEdges(z.corners, *p) }

// countEdges reports whether p is inside: a line from there to the edge of the
// map crosses the border an odd number of times.
func countEdges(corners []Corner, p Point) bool {
	inside := false
	last := len(corners) - 1
	for i := range corners {
		if crosses(p, corners[i].Point, corners[last].Point) {
			inside = !inside
		}
		last = i
	}
	return inside
}

type zoneV2 struct {
	box
	corners []Corner
}

func (z *zoneV2) covers(p *Point) bool {
	return z.holds(*p) && countEdges(z.corners, *p)
}

// box is the smallest rectangle around a zone.
type box struct{ min, max Point }

func boxAround(corners []Corner) box {
	b := box{corners[0].Point, corners[0].Point}
	for _, c := range corners {
		b.min = Point{min(b.min.Lat, c.Lat), min(b.min.Lng, c.Lng)}
		b.max = Point{max(b.max.Lat, c.Lat), max(b.max.Lng, c.Lng)}
	}
	return b
}

func (b *box) holds(p Point) bool {
	return p.Lat >= b.min.Lat && p.Lat <= b.max.Lat &&
		p.Lng >= b.min.Lng && p.Lng <= b.max.Lng
}

// Area is a part of the city.
type Area interface{ Contains(p Point) bool }

// Find returns the index of the first area that contains p, or -1.
func Find(areas []Area, p Point) int {
	for i, area := range areas {
		if area.Contains(p) {
			return i
		}
	}
	return -1
}

type zoneV3 struct {
	box
	corners []Corner
}

func (z *zoneV3) Contains(p Point) bool {
	return z.holds(p) && countEdges(z.corners, p)
}

type zoneV4 struct {
	box
	corners []Corner
}

func (z *zoneV4) Contains(p Point) bool {
	return z.holds(p) && walkEdges(z.corners, p)
}

func walkEdges(corners []Corner, p Point) bool {
	if len(corners) == 0 {
		return false
	}
	inside := false
	last := corners[len(corners)-1].Point
	for i := range corners {
		corner := corners[i].Point
		if crosses(p, corner, last) {
			inside = !inside
		}
		last = corner
	}
	return inside
}

// Zone is an area with a border. It keeps the places and leaves the rest of the
// survey behind.
type Zone struct {
	box
	border []Point
}

// NewZone returns the zone that a survey describes.
func NewZone(corners []Corner) *Zone {
	border := make([]Point, len(corners))
	for i, c := range corners {
		border[i] = c.Point
	}
	return &Zone{boxAround(corners), border}
}

// Contains reports whether p is inside the zone.
func (z *Zone) Contains(p Point) bool { return z.holds(p) && z.surrounds(p) }

func (z *Zone) surrounds(p Point) bool {
	if len(z.border) == 0 {
		return false
	}
	inside := false
	last := z.border[len(z.border)-1]
	for _, corner := range z.border {
		if crosses(p, corner, last) {
			inside = !inside
		}
		last = corner
	}
	return inside
}

// City returns the zones of the survey as areas.
func City() []Area {
	var areas []Area
	for _, corners := range Survey() {
		areas = append(areas, NewZone(corners))
	}
	return areas
}

// RideMap counts the places of all tracks by area.
func RideMap(areas []Area, year []Delivery) []int {
	counts := make([]int, len(areas))
	for _, d := range year {
		for _, p := range d.Track {
			if i := Find(areas, p); i >= 0 {
				counts[i]++
			}
		}
	}
	return counts
}
