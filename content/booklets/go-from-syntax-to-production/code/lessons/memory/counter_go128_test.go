//go:build go1.28

package memory

import (
	"sync"
	"testing"
)

func BenchmarkCounter(b *testing.B) {
	var n sync.Counter[int64]
	b.RunParallel(func(pb *testing.PB) {
		for pb.Next() {
			n.Add(1)
		}
	})
}

func TestCounter(t *testing.T) {
	var n sync.Counter[int64]
	var wg sync.WaitGroup
	for range 4 {
		wg.Go(func() {
			for range 100_000 {
				n.Add(1)
			}
		})
	}
	wg.Wait()
	if n.Value() != 400_000 {
		t.Errorf("received %d, want 400000", n.Value())
	}
}
