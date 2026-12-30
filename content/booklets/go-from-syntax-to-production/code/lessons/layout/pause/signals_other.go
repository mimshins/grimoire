//go:build !unix

package pause

import "os"

// Signals returns nothing, because this system has no signal to spare.
func Signals() []os.Signal { return nil }
