package first

import (
	"fmt"

	"example.com/lessons/failures"
)

// ParsePosition is the parser of chapter 4 with a check that looks complete.
func ParsePosition(report string) (failures.Position, error) {
	p, err := failures.ParsePosition(report)
	if err != nil {
		return failures.Position{}, err
	}
	if p.Lat < -90 || p.Lat > 90 || p.Lon < -180 || p.Lon > 180 {
		return failures.Position{}, fmt.Errorf("%q is not on this planet", report)
	}
	return p, nil
}
