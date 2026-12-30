// Package crowd lets 320 phones come back at once.
package crowd

import (
	"math/rand/v2"
	"sync"
	"testing"
	"testing/synctest"
	"time"
)

// comeBack lets 320 phones lose their connection at the same moment. Each tries
// again after pause(try). The server takes 50 requests in every tenth of a
// second and refuses the rest. It returns how many requests arrived in each
// half second, and when the last phone got through.
func comeBack(t *testing.T, pause func(r *rand.Rand, try int) time.Duration) (
	arrived []int, peak int, done time.Duration,
) {
	synctest.Test(t, func(t *testing.T) {
		var mu sync.Mutex
		inTenth := map[int]int{}
		start := time.Now()
		var phones sync.WaitGroup
		for id := range 320 {
			phones.Go(func() {
				r := rand.New(rand.NewPCG(1, uint64(id)))
				for try := 0; ; try++ {
					time.Sleep(pause(r, try))
					since := time.Since(start)
					mu.Lock()
					tenth, half := int(since/(100*time.Millisecond)), int(since/(500*time.Millisecond))
					inTenth[tenth]++
					for len(arrived) <= half {
						arrived = append(arrived, 0)
					}
					arrived[half]++
					peak = max(peak, inTenth[tenth])
					ok := inTenth[tenth] <= 50
					mu.Unlock()
					if ok {
						return
					}
				}
			})
		}
		phones.Wait()
		done = time.Since(start)
	})
	return arrived, peak, done
}

func doubled(first time.Duration) func(*rand.Rand, int) time.Duration {
	return func(_ *rand.Rand, try int) time.Duration { return first << try }
}

func random(first time.Duration) func(*rand.Rand, int) time.Duration {
	return func(r *rand.Rand, try int) time.Duration {
		return time.Duration(r.Int64N(int64(first << try)))
	}
}

func TestCrowd(t *testing.T) {
	for _, tt := range []struct {
		name  string
		pause func(*rand.Rand, int) time.Duration
	}{
		{"1s, doubled", doubled(time.Second)},
		{"up to 1s, doubled", random(time.Second)},
		{"up to 2s, doubled", random(2 * time.Second)},
	} {
		arrived, peak, done := comeBack(t, tt.pause)
		total := 0
		for _, n := range arrived {
			total += n
		}
		t.Logf("%-18s %4d requests, %3d in the worst tenth, last one at %v",
			tt.name, total, peak, done.Round(100*time.Millisecond))
		t.Log(arrived[:min(len(arrived), 40)])
	}
}
