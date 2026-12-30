package patterns

import "context"

// Trip is one ride of a courier.
type Trip struct{ Meters int }

// Meters adds up trips, and gives up when ctx is done.
func Meters(ctx context.Context, trips []Trip) (int, error) {
	meters := 0
	for _, trip := range trips {
		if err := ctx.Err(); err != nil {
			return 0, err
		}
		meters += trip.Meters
	}
	return meters, nil
}
