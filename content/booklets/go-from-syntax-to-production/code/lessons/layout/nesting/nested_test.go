//go:build broken

package nesting

import (
	"fmt"
	"testing"
)

func TestSameAnswer(t *testing.T) {
	for i := range 16 {
		c := Courier{OnDuty: i&1 > 0, Bike: i&2 > 0, Bags: i & 4}
		meters := 1000 + 1000*(i&8/8)
		got, want := fmt.Sprint(Refuse(c, meters)), fmt.Sprint(RefuseNested(c, meters))
		if got != want {
			t.Errorf("Refuse(%+v, %d) = %s, nested says %s", c, meters, got, want)
		}
	}
}
