// Command retain shows a small slice that keeps a large one alive.
package main

import (
	"bytes"
	"fmt"
	"runtime"
)

func firstLine(export []byte) []byte {
	line, _, _ := bytes.Cut(export, []byte("\n"))
	return line
}

func main() {
	var lines, copies [][]byte
	for range 20 {
		export := append([]byte("week 2\n"), make([]byte, 10<<20)...)
		lines = append(lines, firstLine(export))
	}
	fmt.Println("slices:", heapMB(), "MB for", len(lines), "short lines")
	for _, l := range lines {
		copies = append(copies, bytes.Clone(l))
	}
	lines = nil
	fmt.Println("clones:", heapMB(), "MB for", len(copies), "short lines")
	runtime.KeepAlive(copies)
}

func heapMB() uint64 {
	runtime.GC()
	var m runtime.MemStats
	runtime.ReadMemStats(&m)
	return m.HeapAlloc >> 20
}
