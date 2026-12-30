// Command stack goes deeper and deeper and prints a line whenever the stack
// has moved to another place.
package main

import (
	"fmt"
	"unsafe"
)

func main() {
	done := make(chan struct{})
	go func() {
		defer close(done)
		var top int
		down(&top, address(&top), 0)
	}()
	<-done
}

func address(p *int) uintptr { return uintptr(unsafe.Pointer(p)) }

// down compares the address of top with the one it had a call earlier.
func down(top *int, before uintptr, depth int) {
	if depth > 2000 {
		return
	}
	var here int
	if now := address(top); now != before {
		used := now - address(&here)
		fmt.Printf("depth %4d, %6d bytes in use: top moved from %#x to %#x\n",
			depth, used, before, now)
	}
	down(top, address(top), depth+1)
}
