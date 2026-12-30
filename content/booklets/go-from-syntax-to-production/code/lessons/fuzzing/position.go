package fuzzing

import (
	"fmt"

	"example.com/lessons/failures"
)

// ParsePosition reads a report such as "52.0907;5.1214" and refuses anything
// that isn't a place on this planet.
func ParsePosition(report string) (failures.Position, error) {
	p, err := failures.ParsePosition(report)
	if err != nil {
		return failures.Position{}, err
	}
	// Written as what must hold, because every comparison with NaN is false.
	if !(p.Lat >= -90 && p.Lat <= 90 && p.Lon >= -180 && p.Lon <= 180) {
		return failures.Position{}, fmt.Errorf("%q is not on this planet", report)
	}
	return p, nil
}
