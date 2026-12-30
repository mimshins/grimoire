package profiling

import (
	"fmt"
	"io"
	"math"
	"strconv"
	"sync"
	"testing"
)

// BenchmarkKm measures one track again and again, or many tracks in turn.
func BenchmarkKm(b *testing.B) {
	year := Year(10_000)
	for _, tracks := range []struct {
		name string
		of   []Delivery
	}{{"one", year[:1]}, {"all", year}} {
		for _, earth := range []struct {
			name string
			km   func([]Point) float64
		}{{"round", sphereKm}, {"flat", flatKm}, {"map", mapKm}} {
			b.Run("tracks="+tracks.name+"/earth="+earth.name, func(b *testing.B) {
				i := 0
				for b.Loop() {
					earth.km(tracks.of[i].Track)
					if i++; i == len(tracks.of) {
						i = 0
					}
				}
			})
		}
	}
}

// hypotIf is math.Hypot as arm64 has it, without the special cases.
func hypotIf(p, q float64) float64 {
	p, q = math.Abs(p), math.Abs(q)
	if p < q {
		p, q = q, p
	}
	if p == 0 {
		return 0
	}
	q /= p
	return p * math.Sqrt(1+q*q)
}

// hypotMax picks the larger side without a branch.
func hypotMax(p, q float64) float64 {
	p, q = math.Abs(p), math.Abs(q)
	p, q = max(p, q), min(p, q)
	if p == 0 {
		return 0
	}
	q /= p
	return p * math.Sqrt(1+q*q)
}

// BenchmarkHypot shows what the branch in math.Hypot costs. Stretching the
// north makes it the larger side every time.
func BenchmarkHypot(b *testing.B) {
	year := Year(10_000)
	for _, v := range []struct {
		name    string
		hypot   func(p, q float64) float64
		stretch float64
	}{
		{"math", math.Hypot, 1},
		{"if", hypotIf, 1},
		{"max", hypotMax, 1},
		{"math-north", math.Hypot, 1e6},
	} {
		b.Run("by="+v.name, func(b *testing.B) {
			i := 0
			for b.Loop() {
				track := year[i].Track
				for j := 1; j < len(track); j++ {
					from, to := track[j-1], track[j]
					north := (to.Lat - from.Lat) * v.stretch
					east := (to.Lng - from.Lng) * math.Cos(from.Lat*math.Pi/180)
					v.hypot(north, east)
				}
				if i++; i == len(year) {
					i = 0
				}
			}
		})
	}
}

func BenchmarkStatement(b *testing.B) {
	year := Year(120_000)
	for v, write := range []Statement{
		StatementV0, StatementV1, StatementV2,
		StatementV3, StatementV4, StatementV5,
	} {
		b.Run(fmt.Sprintf("v=%d", v), func(b *testing.B) {
			b.ReportAllocs()
			for b.Loop() {
				if err := write(b.Context(), io.Discard, year, localRegister{}); err != nil {
					b.Fatal(err)
				}
			}
		})
	}
}

// BenchmarkGrowth writes statements for more and more deliveries.
func BenchmarkGrowth(b *testing.B) {
	for _, n := range []int{15_000, 30_000, 60_000, 120_000} {
		year := Year(n)
		for v, write := range []Statement{StatementV2, StatementV3} {
			b.Run(fmt.Sprintf("n=%d/v=%d", n, v+2), func(b *testing.B) {
				for b.Loop() {
					if err := write(b.Context(), io.Discard, year, localRegister{}); err != nil {
						b.Fatal(err)
					}
				}
			})
		}
	}
}

func BenchmarkFind(b *testing.B) {
	var places []Point
	for _, d := range Year(1000) {
		places = append(places, d.Track...)
	}
	for _, v := range zoneVersions() {
		b.Run(v.name, func(b *testing.B) {
			b.ReportAllocs()
			i := 0
			for b.Loop() {
				v.find(places[i])
				if i++; i == len(places) {
					i = 0
				}
			}
		})
	}
}

func BenchmarkRideMap(b *testing.B) {
	areas, year := City(), Year(12_000)
	for b.Loop() {
		RideMap(areas, year)
	}
}

func BenchmarkScreen(b *testing.B) {
	board := NewBoard()
	for i := range couriers {
		board.Report(firstCourier+i, Point{52.09, 5.12})
	}
	for b.Loop() {
		if _, err := board.ScreenV2(); err != nil {
			b.Fatal(err)
		}
	}
}

// BenchmarkReport measures a report while a screen asks for the board all the
// time.
func BenchmarkReport(b *testing.B) {
	for v, screen := range []func(*Board) ([]byte, error){
		(*Board).ScreenV1, (*Board).ScreenV2,
	} {
		b.Run(fmt.Sprintf("v=%d", v+1), func(b *testing.B) {
			board := NewBoard()
			for i := range couriers {
				board.Report(firstCourier+i, Point{52.09, 5.12})
			}
			stop := make(chan struct{})
			var dispatcher sync.WaitGroup
			dispatcher.Go(func() {
				for {
					select {
					case <-stop:
						return
					default:
					}
					if _, err := screen(board); err != nil {
						b.Error(err)
						return
					}
				}
			})
			b.RunParallel(func(pb *testing.PB) {
				for pb.Next() {
					board.Report(212, Point{52.09, 5.12})
				}
			})
			close(stop)
			dispatcher.Wait()
		})
	}
}

func BenchmarkDecimal(b *testing.B) {
	km := 3.47
	b.Run("with=fmt", func(b *testing.B) {
		b.ReportAllocs()
		for b.Loop() {
			_ = fmt.Sprintf("%.1f", km)
		}
	})
	b.Run("with=format", func(b *testing.B) {
		b.ReportAllocs()
		for b.Loop() {
			_ = strconv.FormatFloat(km, 'f', 1, 64)
		}
	})
	b.Run("with=append", func(b *testing.B) {
		b.ReportAllocs()
		buf := make([]byte, 0, 24)
		for b.Loop() {
			buf = strconv.AppendFloat(buf[:0], km, 'f', 1, 64)
		}
	})
}

// BenchmarkHeader writes a fixed line, converting it each time or once.
func BenchmarkHeader(b *testing.B) {
	const header = "order,delivered at,courier,kilometers,euros\n"
	var w io.Writer = io.Discard
	b.Run("converted=each", func(b *testing.B) {
		b.ReportAllocs()
		for b.Loop() {
			w.Write([]byte(header))
		}
	})
	b.Run("converted=once", func(b *testing.B) {
		b.ReportAllocs()
		line := []byte(header)
		for b.Loop() {
			w.Write(line)
		}
	})
}
