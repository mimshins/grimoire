//go:build broken

package first

import (
	"testing"
	"testing/synctest"
	"time"
)

func TestRoster(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		loads := 0
		roster := &Roster{Load: func() []string {
			loads++
			time.Sleep(2 * time.Second) // as slow as the real thing
			return []string{"Aya", "Wim"}
		}}
		for range 3 {
			go roster.Names()
		}
		synctest.Sleep(3 * time.Second)
		if loads != 1 {
			t.Errorf("%d loads for three callers", loads)
		}
	})
}
