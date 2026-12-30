// Package citygrid turns the city's coordinates into degrees, with the C code
// that the city publishes.
package citygrid

/*
#cgo noescape grid_to_degrees
#cgo nocallback grid_to_degrees
#include "citygrid.h"
*/
import "C"

import (
	"fmt"
	"unsafe"

	"example.com/lessons/reflection/grid"
)

// One converts a single point.
func One(p grid.Point) (grid.Position, error) {
	in := C.grid_point{east: C.double(p.East), north: C.double(p.North)}
	var out C.degree_point
	if ret, err := C.grid_to_degrees(&in, &out, 1); ret != 0 {
		return grid.Position{}, fmt.Errorf("converting %v: %w", p, err)
	}
	return grid.Position{Lat: float64(out.lat), Lng: float64(out.lng)}, nil
}

// These lines don't compile unless the Go and the C structs have one size.
var (
	_ = [1]struct{}{}[unsafe.Sizeof(grid.Point{})-C.sizeof_grid_point]
	_ = [1]struct{}{}[unsafe.Sizeof(grid.Position{})-C.sizeof_degree_point]
)

// All converts many points with one call. C counts them in an int, so there may
// be at most two billion.
func All(points []grid.Point) ([]grid.Position, error) {
	if len(points) == 0 {
		return nil, nil
	}
	out := make([]grid.Position, len(points))
	ret, err := C.grid_to_degrees(
		(*C.grid_point)(unsafe.Pointer(&points[0])),
		(*C.degree_point)(unsafe.Pointer(&out[0])),
		C.int(len(points)))
	if ret != 0 {
		return nil, fmt.Errorf("converting %d points: %w", len(points), err)
	}
	return out, nil
}
