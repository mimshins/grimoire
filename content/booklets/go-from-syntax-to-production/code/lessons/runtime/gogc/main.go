// Command gogc keeps the last million positions, receives forty million, and
// says what the garbage collector cost. Set GOGC and GOMEMLIMIT to compare.
package main

import (
	"fmt"
	"runtime/metrics"
	"time"
)

type courier struct{ id int }

type position struct {
	courier  *courier
	lat, lng float64
	at       time.Time
}

const live = 1_000_000

func main() {
	couriers := make([]*courier, 500)
	for i := range couriers {
		couriers[i] = &courier{id: i}
	}
	last, now := make([]*position, live), time.Now()
	receive := func(i int) {
		last[i%live] = &position{couriers[i%500], 52.0907, 5.1214, now}
	}
	for i := range live {
		receive(i)
	}

	var peak uint64
	before, start := read(), time.Now()
	for i := range 40 * live {
		receive(i)
		if i%100_000 == 0 {
			peak = max(peak, read().heap)
		}
	}
	took, after := time.Since(start), read()
	fmt.Printf("%5.2f s, %4d cycles, %5.2f CPU seconds for the GC, peak %3d MB\n",
		took.Seconds(), after.cycles-before.cycles, after.gc-before.gc, peak>>20)
}

type reading struct {
	heap, cycles uint64
	gc           float64
}

func read() reading {
	s := []metrics.Sample{
		{Name: "/memory/classes/heap/objects:bytes"},
		{Name: "/gc/cycles/total:gc-cycles"},
		{Name: "/cpu/classes/gc/total:cpu-seconds"},
	}
	metrics.Read(s)
	return reading{s[0].Value.Uint64(), s[1].Value.Uint64(), s[2].Value.Float64()}
}
