package geo_test

import (
	"fmt"
	"testing"

	"example.com/lessons/layout/after/internal/geo"
)

func ExampleMeters() {
	restaurant := geo.Point{Lat: 52.0907, Lon: 5.1214}
	bram := geo.Point{Lat: 52.1030, Lon: 5.1020}
	fmt.Println(geo.Meters(restaurant, bram), "m")
	// Output: 1905 m
}

func TestParseRejects(t *testing.T) {
	for _, s := range []string{"", "52.0907", "52.0907;5.1214", "north,5.1", "52.1,"} {
		if p, err := geo.Parse(s); err == nil {
			t.Errorf("Parse(%q) = %v, want an error", s, p)
		}
	}
}
