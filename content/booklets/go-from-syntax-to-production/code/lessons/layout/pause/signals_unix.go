//go:build unix

package pause

import (
	"os"
	"syscall"
)

// Signals returns the signals that pause the worker.
func Signals() []os.Signal { return []os.Signal{syscall.SIGUSR1} }
