package first

// Split divides cents among couriers, by the meters that each of them rode.
func Split(cents int64, meters ...int64) []int64 {
	var total int64
	for _, m := range meters {
		total += m
	}
	parts := make([]int64, len(meters))
	left := cents
	for i, m := range meters {
		parts[i] = cents * m / total
		left -= parts[i]
	}
	for i := range left { // the cents that didn't divide
		parts[i]++
	}
	return parts
}
