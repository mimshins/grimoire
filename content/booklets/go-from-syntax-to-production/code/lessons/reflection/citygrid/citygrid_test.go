//go:build cgo

package citygrid

import (
	"errors"
	"math"
	"syscall"
	"testing"

	"example.com/lessons/reflection/grid"
)

func points(n int) []grid.Point {
	list := make([]grid.Point, n)
	for i := range list {
		list[i] = grid.Point{East: float64(i%200)*100 - 10_000, North: float64(i%130)*150 - 9_000}
	}
	return list
}

// TestPortAgrees holds the Go port against the city's C code.
func TestPortAgrees(t *testing.T) {
	in := points(10_000)
	all, err := All(in)
	if err != nil {
		t.Fatal(err)
	}
	for i, p := range in {
		one, err := One(p)
		if err != nil {
			t.Fatal(err)
		}
		port, err := p.Degrees()
		if err != nil {
			t.Fatal(err)
		}
		if one != all[i] || math.Abs(port.Lat-one.Lat) > 1e-9 || math.Abs(port.Lng-one.Lng) > 1e-9 {
			t.Fatalf("%v: One %v, All %v, port %v", p, one, all[i], port)
		}
	}
}

func TestFar(t *testing.T) {
	for _, p := range []grid.Point{{East: 30_000}, {North: math.NaN()}} {
		if _, err := All([]grid.Point{{}, p}); !errors.Is(err, syscall.EDOM) {
			t.Errorf("All with %v: %v", p, err)
		}
		if _, err := One(p); !errors.Is(err, syscall.EDOM) {
			t.Errorf("One(%v): %v", p, err)
		}
		if _, err := p.Degrees(); !errors.Is(err, grid.ErrFar) {
			t.Errorf("%v.Degrees(): %v", p, err)
		}
	}
}

func BenchmarkThousandPoints(b *testing.B) {
	in := points(1000)
	out := make([]grid.Position, len(in))
	b.Run("1000 calls to C", func(b *testing.B) {
		b.ReportAllocs()
		for b.Loop() {
			for i, p := range in {
				out[i], _ = One(p)
			}
		}
	})
	b.Run("1 call to C", func(b *testing.B) {
		b.ReportAllocs()
		for b.Loop() {
			if _, err := All(in); err != nil {
				b.Fatal(err)
			}
		}
	})
	b.Run("Go", func(b *testing.B) {
		b.ReportAllocs()
		for b.Loop() {
			for i, p := range in {
				out[i], _ = p.Degrees()
			}
		}
	})
}
