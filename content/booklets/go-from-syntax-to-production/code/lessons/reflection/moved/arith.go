//go:build broken

package main

import "unsafe"

// lng is correct, and older than unsafe.Add.
func lng(p *position) float64 {
	return *(*float64)(unsafe.Pointer(uintptr(unsafe.Pointer(p)) + unsafe.Offsetof(p.Lng)))
}
