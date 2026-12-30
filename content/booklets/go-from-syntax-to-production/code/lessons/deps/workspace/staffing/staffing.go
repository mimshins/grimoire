// Package staffing plans how many couriers the city needs.
package staffing

// Couriers says how many couriers each zone needs on a normal evening.
func Couriers() map[string]int {
	return map[string]int{"north": 4, "center": 9, "south": 5}
}
