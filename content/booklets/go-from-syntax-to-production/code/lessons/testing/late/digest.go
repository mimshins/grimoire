package late

import (
	"fmt"
	"io"
	"text/tabwriter"
	"time"
)

// Pickup is an order that waited, and the moment somebody came for it.
type Pickup struct {
	Order
	At time.Time
}

// Digest writes the evening's late orders as a table, in the given order.
func Digest(w io.Writer, evening time.Time, pickups []Pickup) error {
	tw := tabwriter.NewWriter(w, 0, 0, 2, ' ', 0)
	fmt.Fprintf(tw, "Late orders, %s\n\n", evening.Format("Monday 2 January 2006"))
	fmt.Fprintln(tw, "ORDER\tRESTAURANT\tREADY\tWAITED")
	for _, p := range pickups {
		fmt.Fprintf(tw, "%d\t%s\t%s\t%s\n", p.ID, p.Restaurant,
			p.ReadyAt.Format("15:04"), waited(p.At.Sub(p.ReadyAt)))
	}
	return tw.Flush()
}
