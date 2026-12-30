package fuzzing

import (
	"math"
	"testing"

	"example.com/lessons/failures"
)

func onPlanet(p failures.Position) bool {
	return math.Abs(p.Lat) <= 90 && math.Abs(p.Lon) <= 180
}

func FuzzParsePosition(f *testing.F) {
	f.Add("52.0907;5.1214")
	f.Add("NaN;NaN")
	f.Add("-Inf;+infinity")
	f.Add("0x1p5;1e2")
	f.Fuzz(func(t *testing.T, report string) {
		p, err := ParsePosition(report)
		if err == nil && !onPlanet(p) {
			t.Errorf("%q was read as %v", report, p)
		}
	})
}

// TestNearestToEverything shows what a position of NaN did in the old code.
func TestNearestToEverything(t *testing.T) {
	kitchen := failures.Position{Lat: 52.0907, Lon: 5.1214}
	joost, err := failures.ParsePosition("NaN;NaN")
	if err != nil {
		t.Fatal(err)
	}
	if got := kitchen.Meters(joost); got > 0 {
		t.Errorf("%d meters, update the chapter", got)
	} else {
		t.Log(joost, got, "meters")
	}
}
