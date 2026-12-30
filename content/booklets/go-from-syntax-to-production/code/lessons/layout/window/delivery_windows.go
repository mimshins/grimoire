//go:build broken

package window

import "time"

// Window is the time a customer was promised.
type Window struct{ From, To time.Time }
