//go:build broken

package first

import (
	"math"
	"testing"

	"example.com/lessons/failures"
)

func onPlanet(p failures.Position) bool {
	return math.Abs(p.Lat) <= 90 && math.Abs(p.Lon) <= 180
}

func FuzzChapter4(f *testing.F) {
	f.Add("52.0907;5.1214")
	f.Fuzz(func(t *testing.T, report string) {
		p, err := failures.ParsePosition(report)
		if err == nil && !onPlanet(p) {
			t.Errorf("%q was read as %v", report, p)
		}
	})
}

func FuzzParsePosition(f *testing.F) {
	f.Add("52.0907;5.1214")
	f.Fuzz(func(t *testing.T, report string) {
		p, err := ParsePosition(report)
		if err == nil && !onPlanet(p) {
			t.Errorf("%q was read as %v", report, p)
		}
	})
}

// FuzzVocabulary starts from what strconv.ParseFloat understands.
func FuzzVocabulary(f *testing.F) {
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

// FuzzHint starts one letter away from a word that the parser knows.
func FuzzHint(f *testing.F) {
	f.Add("na;5")
	f.Fuzz(func(t *testing.T, report string) {
		p, err := ParsePosition(report)
		if err == nil && !onPlanet(p) {
			t.Errorf("%q was read as %v", report, p)
		}
	})
}
