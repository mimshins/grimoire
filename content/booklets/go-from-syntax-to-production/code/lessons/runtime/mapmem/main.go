// Command mapmem fills a map, empties it, and asks after the memory.
package main

import (
	"fmt"
	"maps"
	"runtime"
)

func main() {
	seen := make(map[int64]int64)
	for id := range int64(1_000_000) {
		seen[id] = id
	}
	fmt.Println("a million entries:", heapMB(), "MB")
	for id := range int64(999_990) {
		delete(seen, id)
	}
	fmt.Println("ten entries:      ", heapMB(), "MB")
	seen = maps.Clone(seen)
	fmt.Println("maps.Clone:       ", heapMB(), "MB")
	seen = maps.Collect(maps.All(seen))
	fmt.Println("a new map:        ", heapMB(), "MB")
	runtime.KeepAlive(seen)
}

func heapMB() uint64 {
	runtime.GC()
	var m runtime.MemStats
	runtime.ReadMemStats(&m)
	return m.HeapAlloc >> 20
}
