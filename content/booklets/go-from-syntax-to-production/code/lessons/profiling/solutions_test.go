package profiling

import (
	"bytes"
	"context"
	"encoding/csv"
	"fmt"
	"io"
	"math"
	"sync"
	"testing"
)

// The solutions to the exercises of chapter 27.

// Grid knows which zones reach into which square of the city.
type Grid struct {
	zones   []*Zone
	squares map[square][]int
}

// square is a hundredth of a degree wide and high.
type square struct{ lat, lng int }

func squareOf(p Point) square {
	return square{int(math.Floor(p.Lat * 100)), int(math.Floor(p.Lng * 100))}
}

// NewGrid returns a grid for the zones.
func NewGrid(zones []*Zone) *Grid {
	g := &Grid{zones, map[square][]int{}}
	for i, z := range zones {
		from, to := squareOf(z.min), squareOf(z.max)
		for lat := from.lat; lat <= to.lat; lat++ {
			for lng := from.lng; lng <= to.lng; lng++ {
				s := square{lat, lng}
				g.squares[s] = append(g.squares[s], i)
			}
		}
	}
	return g
}

// Find returns the index of the first zone that contains p, or -1.
func (g *Grid) Find(p Point) int {
	for _, i := range g.squares[squareOf(p)] {
		if g.zones[i].Contains(p) {
			return i
		}
	}
	return -1
}

func cityGrid() *Grid {
	var zones []*Zone
	for _, corners := range Survey() {
		zones = append(zones, NewZone(corners))
	}
	return NewGrid(zones)
}

func TestGrid(t *testing.T) {
	areas, grid := City(), cityGrid()
	for _, d := range Year(2000) {
		for _, p := range d.Track {
			if got, want := grid.Find(p), Find(areas, p); got != want {
				t.Fatalf("%v is in zone %d, want %d", p, got, want)
			}
		}
	}
}

func BenchmarkGrid(b *testing.B) {
	grid, year := cityGrid(), Year(12_000)
	counts := make([]int, len(grid.zones))
	for b.Loop() {
		for _, d := range year {
			for _, p := range d.Track {
				if i := grid.Find(p); i >= 0 {
					counts[i]++
				}
			}
		}
	}
}

// StatementSorted needs the deliveries in the order of their numbers.
func StatementSorted(ctx context.Context, w io.Writer, year []Delivery, r Register) error {
	names, err := r.All(ctx)
	if err != nil {
		return err
	}
	out := csv.NewWriter(w)
	last := -1
	for _, d := range year {
		if d.Order == last {
			continue // the phone reported it twice
		}
		last = d.Order
		if err := out.Write(row(d, names[d.Courier], mapKm(d.Track))); err != nil {
			return fmt.Errorf("writing order %d: %w", d.Order, err)
		}
	}
	out.Flush()
	return out.Error()
}

func TestStatementSorted(t *testing.T) {
	year := Year(2000)
	var got, want bytes.Buffer
	if err := StatementV4(t.Context(), &want, year, localRegister{}); err != nil {
		t.Fatal(err)
	}
	if err := StatementSorted(t.Context(), &got, year, localRegister{}); err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got.Bytes(), want.Bytes()) {
		t.Error("the sorted statement differs from version 4")
	}
}

func BenchmarkSeen(b *testing.B) {
	year := Year(120_000)
	b.Run("in=map", func(b *testing.B) {
		b.ReportAllocs()
		for b.Loop() {
			StatementV4(b.Context(), io.Discard, year, localRegister{})
		}
	})
	b.Run("in=order", func(b *testing.B) {
		b.ReportAllocs()
		for b.Loop() {
			StatementSorted(b.Context(), io.Discard, year, localRegister{})
		}
	})
}

var buffers = sync.Pool{New: func() any { return new(bytes.Buffer) }}

func receipt(d Delivery) []byte {
	buf := buffers.Get().(*bytes.Buffer)
	defer buffers.Put(buf)
	buf.Reset()
	fmt.Fprintf(buf, "order %d: %d.%02d", d.Order, d.Cents/100, d.Cents%100)
	return bytes.Clone(buf.Bytes())
}

func TestReceipt(t *testing.T) {
	first := receipt(Delivery{Order: 1048211, Cents: 902})
	receipt(Delivery{Order: 1048212, Cents: 402})
	if got := string(first); got != "order 1048211: 9.02" {
		t.Errorf("the first receipt says %q", got)
	}
}
