//go:build broken

// Command outsider imports a package that isn't meant for it.
package main

import "example.com/lessons/layout/after/internal/geo"

func main() { println(geo.Meters(geo.Point{}, geo.Point{})) }
