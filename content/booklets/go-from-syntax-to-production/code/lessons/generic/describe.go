package generic

import "strconv"

// Describe is how not to do it: it accepts every type and handles two.
func Describe[T any](v T) string {
	switch v := any(v).(type) {
	case OrderID:
		return "order " + strconv.FormatInt(int64(v), 10)
	case Meters:
		return strconv.Itoa(int(v)) + " m"
	}
	return "?"
}
