//go:build broken

package main

type position struct{ Lat, Lng float64 }

type report struct {
	position
	Courier int
}

type ping struct {
	*position
	Courier int
}

type leg struct{ From, To position }

func main() {
	_ = report{position: position{Lat: 52.0907}, Lng: 5.1214}
	_ = ping{Lat: 52.0907, Courier: 212}
	_ = leg{From.Lat: 52.0907}
}
