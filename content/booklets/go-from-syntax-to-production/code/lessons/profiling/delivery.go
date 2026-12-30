package profiling

import (
	"math"
	"math/rand/v2"
	"time"
)

// Point is a place, in degrees.
type Point struct{ Lat, Lng float64 }

// Delivery is one delivery and the places the courier reported on the way.
type Delivery struct {
	Order   int
	Courier int
	At      time.Time
	Cents   int64 // fee and tip
	Track   []Point
}

// The couriers have the numbers 200 to 519.
const (
	firstCourier = 200
	couriers     = 320
)

// trackPoints is how many places a phone reports during one delivery.
const trackPoints = 24

// Year makes up n deliveries of 2026, the same ones every time. One in 500 is
// there twice, because a phone lost its connection and reported again.
func Year(n int) []Delivery {
	random := rand.New(rand.NewPCG(2026, 27))
	start := time.Date(2026, 1, 1, 11, 0, 0, 0, time.UTC)
	apart := 364 * 24 * time.Hour / time.Duration(n)
	points := make([]Point, 0, n*trackPoints)
	all := make([]Delivery, 0, n)
	for i := range n {
		if i%500 == 499 {
			all = append(all, all[len(all)-1])
			continue
		}
		from := len(points)
		at := Point{52.04 + random.Float64()*0.10, 5.04 + random.Float64()*0.16}
		north, east := random.Float64()-0.5, random.Float64()-0.5
		for range trackPoints {
			points = append(points, at)
			at.Lat += (north + random.Float64() - 0.5) * 0.001
			at.Lng += (east + random.Float64() - 0.5) * 0.0016
		}
		all = append(all, Delivery{
			Order:   924_000 + i,
			Courier: firstCourier + random.IntN(couriers),
			At:      start.Add(time.Duration(i) * apart),
			Cents:   350 + random.Int64N(700),
			Track:   points[from:len(points):len(points)],
		})
	}
	return all
}

// onSphere returns the distance between two points in meters, on a round earth.
func onSphere(a, b Point) float64 {
	const radius, radians = 6_371_000, math.Pi / 180
	north := math.Sin((b.Lat - a.Lat) * radians / 2)
	east := math.Sin((b.Lng - a.Lng) * radians / 2)
	h := north*north + math.Cos(a.Lat*radians)*math.Cos(b.Lat*radians)*east*east
	return 2 * radius * math.Asin(math.Sqrt(h))
}

// onFlat returns the distance between two points in meters, on a flat city.
func onFlat(a, b Point) float64 {
	const perDegree = 111_195
	north := (b.Lat - a.Lat) * perDegree
	east := (b.Lng - a.Lng) * perDegree * math.Cos((a.Lat+b.Lat)/2*math.Pi/180)
	return math.Hypot(north, east)
}

// sphereKm returns the length of a track in kilometers, as it was measured until
// 7 January.
func sphereKm(track []Point) float64 {
	var meters float64
	for i := 1; i < len(track); i++ {
		meters += onSphere(track[i-1], track[i])
	}
	return meters / 1000
}

// flatKm returns the length of a track in kilometers.
func flatKm(track []Point) float64 {
	var meters float64
	for i := 1; i < len(track); i++ {
		meters += onFlat(track[i-1], track[i])
	}
	return meters / 1000
}

// onMap returns the distance between two points in meters, on a flat city. It
// does without the care that math.Hypot takes with enormous numbers.
func onMap(a, b Point) float64 {
	const perDegree = 111_195
	north := (b.Lat - a.Lat) * perDegree
	east := (b.Lng - a.Lng) * perDegree * math.Cos((a.Lat+b.Lat)/2*math.Pi/180)
	return math.Sqrt(north*north + east*east)
}

// mapKm returns the length of a track in kilometers.
func mapKm(track []Point) float64 {
	var meters float64
	for i := 1; i < len(track); i++ {
		meters += onMap(track[i-1], track[i])
	}
	return meters / 1000
}
