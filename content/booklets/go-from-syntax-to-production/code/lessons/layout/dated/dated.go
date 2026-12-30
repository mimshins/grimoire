//go:build broken

// Package dated is correct and written the way we wrote Go in 2020.
package dated

import (
	"sort"
	"strings"
)

// Report describes the couriers of an evening.
func Report(names []string, limit int) map[string]interface{} {
	sorted := make([]string, len(names))
	copy(sorted, names)
	sort.Slice(sorted, func(i, j int) bool { return sorted[i] < sorted[j] })

	n := len(sorted)
	if n > limit {
		n = limit
	}
	lines := ""
	for i := 0; i < n; i++ {
		lines += sorted[i] + "\n"
	}
	return map[string]interface{}{"count": len(names), "lines": lines}
}

// Contains reports whether a comma-separated list has a name in it.
func Contains(list, name string) bool {
	for _, part := range strings.Split(list, ",") {
		if strings.TrimSpace(part) == name {
			return true
		}
	}
	return false
}
