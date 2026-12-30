package fuzzing

import (
	"slices"
	"testing"
	"time"
)

// fee is what a courier gets for a trip, in cents.
func fee(meters int) int { return 250 + (meters*18+50)/100 }

func BenchmarkFee(b *testing.B) {
	b.Run("loop=N/arg=constant", func(b *testing.B) {
		for range b.N {
			fee(1900)
		}
	})
	b.Run("loop=N/arg=variable", func(b *testing.B) {
		meters := 1900
		for range b.N {
			fee(meters)
			meters++
		}
	})
	b.Run("loop=Loop/arg=constant", func(b *testing.B) {
		for b.Loop() {
			fee(1900)
		}
	})
	b.Run("loop=Loop/arg=variable", func(b *testing.B) {
		meters := 1900
		for b.Loop() {
			fee(meters)
			meters++
		}
	})
	b.Run("loop=empty", func(b *testing.B) {
		for b.Loop() {
		}
	})
}

var lengths = slices.Repeat([]time.Duration{6 * time.Hour, 11 * time.Hour}, 5_000)

var total time.Duration // keeps the b.N version honest

func longShifts(s []time.Duration) (sum time.Duration) {
	for d := range slices.Values(s) {
		if d > 10*time.Hour {
			sum += d
		}
	}
	return sum
}

func BenchmarkLongShifts(b *testing.B) {
	b.Run("where=body", func(b *testing.B) {
		b.ReportAllocs()
		for b.Loop() {
			var sum time.Duration
			for d := range slices.Values(lengths) {
				if d > 10*time.Hour {
					sum += d
				}
			}
		}
	})
	b.Run("where=body/loop=N", func(b *testing.B) {
		b.ReportAllocs()
		for range b.N {
			var sum time.Duration
			for d := range slices.Values(lengths) {
				if d > 10*time.Hour {
					sum += d
				}
			}
			total = sum
		}
	})
	b.Run("where=function", func(b *testing.B) {
		b.ReportAllocs()
		for b.Loop() {
			longShifts(lengths)
		}
	})
}
