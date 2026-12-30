// Package nesting decides twice whether a courier can carry an order.
package nesting

import "errors"

// Courier is somebody who might carry an order.
type Courier struct {
	OnDuty bool
	Bike   bool
	Bags   int
}

// Refuse returns the reason why c can't carry an order over a distance, or nil.
func Refuse(c Courier, meters int) error {
	if !c.OnDuty {
		return errors.New("off duty")
	}
	if !c.Bike && meters > 1500 {
		return errors.New("too far on foot")
	}
	if c.Bags == 0 {
		return errors.New("no bag left")
	}
	return nil
}
