// Package shipping holds the examples of chapter 29.
package shipping

import (
	"fmt"
	"hash/fnv"
)

// InRollout reports whether a courier belongs to the given percentage of
// couriers who get a feature. The answer for a courier is always the same, and
// a higher percentage only adds couriers.
func InRollout(feature string, courierID int64, percent uint32) bool {
	h := fnv.New32a()
	fmt.Fprintf(h, "%s:%d", feature, courierID)
	return h.Sum32()%100 < percent
}
