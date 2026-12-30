// Command marking stores a million positions in three ways, and measures the
// processor time of one garbage collection for each.
package main

import (
	"fmt"
	"runtime"
	"runtime/metrics"
	"time"
)

type courier struct{ id int }

type position struct {
	courier  *courier
	lat, lng float64
	at       time.Time // has a pointer to its time zone
}

// packed holds the same facts without a pointer.
type packed struct {
	lat, lng float64
	at       int64 // nanoseconds since 1970
	courier  int32 // index into the list of couriers
}

const n = 1_000_000

func main() {
	wim, now := &courier{id: 212}, time.Now()

	pointers := make([]*position, n)
	for i := range pointers {
		pointers[i] = &position{wim, 52.0907, 5.1214, now}
	}
	fmt.Printf("[]*position %6.2f ms\n", collect())
	runtime.KeepAlive(pointers)
	pointers = nil

	values := make([]position, n)
	for i := range values {
		values[i] = position{wim, 52.0907, 5.1214, now}
	}
	fmt.Printf("[]position  %6.2f ms\n", collect())
	runtime.KeepAlive(values)
	values = nil

	flat := make([]packed, n)
	for i := range flat {
		flat[i] = packed{52.0907, 5.1214, now.UnixNano(), 212}
	}
	fmt.Printf("[]packed    %6.2f ms\n", collect())
	runtime.KeepAlive(flat)
}

// collect runs the collector once to throw away the past, then twenty times,
// and returns the processor time of one run in milliseconds.
func collect() float64 {
	const runs = 20
	runtime.GC()
	before := markSeconds()
	for range runs {
		runtime.GC()
	}
	return (markSeconds() - before) / runs * 1000
}

func markSeconds() float64 {
	s := []metrics.Sample{
		{Name: "/cpu/classes/gc/mark/dedicated:cpu-seconds"},
		{Name: "/cpu/classes/gc/mark/idle:cpu-seconds"},
		{Name: "/cpu/classes/gc/mark/assist:cpu-seconds"},
	}
	metrics.Read(s)
	return s[0].Value.Float64() + s[1].Value.Float64() + s[2].Value.Float64()
}
