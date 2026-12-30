package channels

import (
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"
)

// lag returns how old the position on the map is at the end of a ride of 20
// minutes. A report arrives every second, and drawing one takes 1.2 seconds.
func lag(t *testing.T, size int, put func(chan Position, Position)) int {
	behind := 0
	synctest.Test(t, func(t *testing.T) {
		reports := make(chan Position, size)
		drawn := make(chan struct{})
		var shown atomic.Int64
		go func() {
			defer close(drawn)
			for p := range reports {
				time.Sleep(1200 * time.Millisecond)
				shown.Store(int64(p.Second))
			}
		}()
		for s := range 1200 {
			put(reports, Position{Second: s})
			time.Sleep(time.Second)
		}
		synctest.Wait()
		behind = 1200 - int(shown.Load())
		close(reports)
		<-drawn
	})
	return behind
}

func TestLag(t *testing.T) {
	send := func(c chan Position, p Position) { c <- p }
	if got := lag(t, 1000, send); got != 201 {
		t.Errorf("a buffer of 1000 is %d seconds behind, want 201", got)
	}
	if got := lag(t, 1, Replace); got != 2 {
		t.Errorf("replacing is %d seconds behind, want 2", got)
	}
}
