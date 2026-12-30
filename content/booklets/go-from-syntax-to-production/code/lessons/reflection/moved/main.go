//go:build broken

// Command moved keeps the address of a variable as a number, and then the
// variable moves.
package main

import (
	"fmt"
	"unsafe"
)

type position struct{ Lat, Lng float64 }

func main() {
	p := position{Lat: 52.0913, Lng: 5.1216}
	addr := uintptr(unsafe.Pointer(&p)) + unsafe.Offsetof(p.Lng)

	deep(1000) // the stack grows, so it moves to a larger place

	p.Lng = 5.1300
	stale := *(*float64)(unsafe.Pointer(addr))
	fresh := *(*float64)(unsafe.Add(unsafe.Pointer(&p), unsafe.Offsetof(p.Lng)))
	fmt.Println(stale, fresh)
}

//go:noinline
func deep(n int) byte {
	var frame [128]byte
	if n > 0 {
		frame[n%128] = deep(n - 1)
	}
	return frame[0]
}
