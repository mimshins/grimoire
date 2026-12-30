//go:build broken

package main

// defaultTip needs the new(expr) of Go 1.26.
var defaultTip = new(500)
