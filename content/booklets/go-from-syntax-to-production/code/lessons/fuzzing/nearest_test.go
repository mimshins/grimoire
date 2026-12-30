package fuzzing

import (
	"fmt"
	"math/rand/v2"
	"slices"
	"testing"
)

// FuzzNearest uses the old function as the judge of the new one.
func FuzzNearest(f *testing.F) {
	f.Add([]byte("a few couriers"), 3)
	f.Fuzz(func(t *testing.T, distances []byte, n int) {
		if n < 0 || n > 100 {
			t.Skip()
		}
		var offers []Offer
		for i, d := range distances {
			offers = append(offers, Offer{CourierID: int64(i), Meters: int(d)})
		}
		got := NearestScan(offers, n)
		if want := NearestSort(offers, n); !slices.Equal(got, want) {
			t.Errorf("NearestScan = %v, want %v", got, want)
		}
	})
}

// around returns that many offers at random distances, the same every time.
func around(couriers int) []Offer {
	r := rand.New(rand.NewPCG(18, 40))
	offers := make([]Offer, couriers)
	for i := range offers {
		offers[i] = Offer{OrderID: 1048211, CourierID: int64(200 + i), Meters: r.IntN(5000)}
	}
	return offers
}

func BenchmarkFirstTry(b *testing.B) {
	b.Run("impl=sort", func(b *testing.B) {
		offers := around(60)
		for b.Loop() {
			NearestSort(offers, 3)
		}
	})
	b.Run("impl=scan", func(b *testing.B) {
		offers := around(60)
		for b.Loop() {
			NearestScan(offers, 3)
		}
	})
}

func BenchmarkNearest(b *testing.B) {
	for _, couriers := range []int{60, 600} {
		offers := around(couriers)
		work := make([]Offer, couriers)
		b.Run(fmt.Sprintf("couriers=%d/impl=sort", couriers), func(b *testing.B) {
			b.ReportAllocs()
			for b.Loop() {
				copy(work, offers)
				NearestSort(work, 3)
			}
		})
		b.Run(fmt.Sprintf("couriers=%d/impl=scan", couriers), func(b *testing.B) {
			b.ReportAllocs()
			for b.Loop() {
				copy(work, offers)
				NearestScan(work, 3)
			}
		})
	}
}

// BenchmarkEvenings uses one evening again and again, then a thousand copies of
// it, and then a hundred and a thousand evenings that differ.
func BenchmarkEvenings(b *testing.B) {
	r := rand.New(rand.NewPCG(18, 40))
	one := [][]Offer{around(60)}
	copies, many := make([][]Offer, 1000), make([][]Offer, 1000)
	for i := range 1000 {
		copies[i], many[i] = around(60), around(60)
		for j := range many[i] {
			many[i][j].Meters = r.IntN(5000)
		}
	}
	impls := map[string]func([]Offer, int) []Offer{"sort": NearestSort, "scan": NearestScan}
	for _, impl := range []string{"sort", "scan"} {
		nearest := impls[impl]
		for _, input := range []struct {
			name     string
			evenings [][]Offer
		}{{"one", one}, {"copies", copies}, {"hundred", many[:100]}, {"thousand", many}} {
			b.Run(fmt.Sprintf("evenings=%s/impl=%s", input.name, impl), func(b *testing.B) {
				work := make([]Offer, 60)
				i := 0
				for b.Loop() {
					copy(work, input.evenings[i])
					nearest(work, 3)
					if i++; i == len(input.evenings) {
						i = 0
					}
				}
			})
		}
	}
}
