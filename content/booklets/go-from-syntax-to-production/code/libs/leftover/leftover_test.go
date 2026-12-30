//go:build broken

package leftover

import (
	"testing"

	"go.uber.org/goleak"
)

func TestFirst(t *testing.T) {
	defer goleak.VerifyNone(t)
	yes := func(string) bool { return true }
	first([]string{"Aya", "Wim"}, yes)
}
