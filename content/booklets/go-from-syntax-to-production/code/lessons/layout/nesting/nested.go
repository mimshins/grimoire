//go:build broken

package nesting

import "errors"

// RefuseNested does what Refuse does.
func RefuseNested(c Courier, meters int) error {
	var err error
	if c.OnDuty {
		if c.Bike || meters <= 1500 {
			if c.Bags > 0 {
				err = nil
			} else {
				err = errors.New("no bag left")
			}
		} else {
			err = errors.New("too far on foot")
		}
	} else {
		return errors.New("off duty")
	}
	return err
}
