// Command sets measures what one entry costs in the two usual kinds of set.
package main

import (
	"fmt"
	"runtime"
	"strconv"
)

const n = 1_000_000

func main() {
	names := make([]string, n)
	for i := range names {
		names[i] = "courier-" + strconv.Itoa(i)
	}

	before := heapBytes()
	empty := make(map[string]struct{})
	for _, name := range names {
		empty[name] = struct{}{}
	}
	fmt.Printf("map[string]struct{}: %.1f bytes per entry\n", perEntry(before))

	before = heapBytes()
	flags := make(map[string]bool)
	for _, name := range names {
		flags[name] = true
	}
	fmt.Printf("map[string]bool:     %.1f bytes per entry\n", perEntry(before))

	runtime.KeepAlive(names)
	runtime.KeepAlive(empty)
	runtime.KeepAlive(flags)
}

func perEntry(before uint64) float64 {
	return float64(heapBytes()-before) / n
}

func heapBytes() uint64 {
	runtime.GC()
	var m runtime.MemStats
	runtime.ReadMemStats(&m)
	return m.HeapAlloc
}
