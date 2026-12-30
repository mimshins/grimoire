package types

import (
	"fmt"
	"time"
)

// Outcome is how a delivery ended: *Delivered or *Returned. It is nil while
// the food is under way.
type Outcome interface{ outcome() }

// Delivered means that the customer has the food.
type Delivered struct{ At time.Time }

// Returned means that the restaurant has it back.
type Returned struct{ Reason string }

func (*Delivered) outcome() {}
func (*Returned) outcome()  {}

// Describe says how a delivery ended, for a person.
func Describe(o Outcome) string {
	switch o := o.(type) {
	case nil:
		return "under way"
	case *Delivered:
		return "delivered at " + o.At.Format("15:04")
	case *Returned:
		return "returned, " + o.Reason
	}
	panic(fmt.Sprintf("types: no description for %T", o))
}
