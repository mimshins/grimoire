package sequences

import (
	"iter"
	"slices"
	"testing"
	"time"
)

var lengths = slices.Repeat([]time.Duration{6 * time.Hour, 11 * time.Hour}, 5_000)

// The loops are in functions of their own, because b.Loop keeps the variables
// of a loop body alive, and that prevents some of the inlining we measure.

//go:noinline
func sumSlice(s []time.Duration) (sum time.Duration) {
	for _, d := range s {
		if d > 10*time.Hour {
			sum += d
		}
	}
	return sum
}

//go:noinline
func sumValues(s []time.Duration) (sum time.Duration) {
	for d := range slices.Values(s) {
		if d > 10*time.Hour {
			sum += d
		}
	}
	return sum
}

//go:noinline
func sumSeq(seq iter.Seq[time.Duration]) (sum time.Duration) {
	for d := range seq {
		if d > 10*time.Hour {
			sum += d
		}
	}
	return sum
}

//go:noinline
func sumPull(s []time.Duration) (sum time.Duration) {
	next, stop := iter.Pull(slices.Values(s))
	defer stop()
	for d, ok := next(); ok; d, ok = next() {
		if d > 10*time.Hour {
			sum += d
		}
	}
	return sum
}

func perElement(b *testing.B) {
	ns := float64(b.Elapsed().Nanoseconds())
	b.ReportMetric(ns/float64(b.N*len(lengths)), "ns/elem")
}

func BenchmarkSlice(b *testing.B) {
	for b.Loop() {
		sumSlice(lengths)
	}
	perElement(b)
}

func BenchmarkValues(b *testing.B) {
	for b.Loop() {
		sumValues(lengths)
	}
	perElement(b)
}

func BenchmarkSeqParameter(b *testing.B) {
	for b.Loop() {
		sumSeq(slices.Values(lengths))
	}
	perElement(b)
}

func BenchmarkPull(b *testing.B) {
	for b.Loop() {
		sumPull(lengths)
	}
	perElement(b)
}
