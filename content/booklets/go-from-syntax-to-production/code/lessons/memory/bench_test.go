package memory

import (
	"bytes"
	"io"
	"math"
	"runtime"
	"sync"
	"sync/atomic"
	"testing"
)

func BenchmarkCount(b *testing.B) {
	b.Run("mutex", func(b *testing.B) {
		var mu sync.Mutex
		n := 0
		b.RunParallel(func(pb *testing.PB) {
			for pb.Next() {
				mu.Lock()
				n++
				mu.Unlock()
			}
		})
	})
	b.Run("atomic", func(b *testing.B) {
		var n atomic.Int64
		b.RunParallel(func(pb *testing.PB) {
			for pb.Next() {
				n.Add(1)
			}
		})
	})
	b.Run("neighbors", func(b *testing.B) {
		var perZone [4]atomic.Int64
		var next atomic.Int64
		b.RunParallel(func(pb *testing.PB) {
			mine := &perZone[(next.Add(1)-1)%4]
			for pb.Next() {
				mine.Add(1)
			}
		})
	})
	b.Run("padded", func(b *testing.B) {
		var perZone [4]struct {
			n atomic.Int64
			_ [120]byte // 128 bytes with n, one cache line on this Mac
		}
		var next atomic.Int64
		b.RunParallel(func(pb *testing.PB) {
			mine := &perZone[(next.Add(1)-1)%4].n
			for pb.Next() {
				mine.Add(1)
			}
		})
	})
}

const couriers = 1000

// BenchmarkLook reads one courier.
func BenchmarkLook(b *testing.B) {
	b.Run("mutex", func(b *testing.B) {
		var mu sync.Mutex
		m := filled()
		b.RunParallel(func(pb *testing.PB) {
			for i := 1; pb.Next(); i++ {
				mu.Lock()
				_ = m[i%couriers]
				mu.Unlock()
			}
		})
	})
	b.Run("rwmutex", func(b *testing.B) {
		var mu sync.RWMutex
		m := filled()
		b.RunParallel(func(pb *testing.PB) {
			for i := 1; pb.Next(); i++ {
				mu.RLock()
				_ = m[i%couriers]
				mu.RUnlock()
			}
		})
	})
	b.Run("syncmap", func(b *testing.B) {
		var m sync.Map
		for k, v := range filled() {
			m.Store(k, v)
		}
		b.RunParallel(func(pb *testing.PB) {
			for i := 1; pb.Next(); i++ {
				m.Load(i % couriers)
			}
		})
	})
}

// BenchmarkNearest looks at every courier while it holds the lock.
func BenchmarkNearest(b *testing.B) {
	m := filled()
	nearest := func() int {
		best, who := math.Inf(1), 0
		for courier, p := range m {
			if d := math.Hypot(p.Lat-52, p.Lng-5); d < best {
				best, who = d, courier
			}
		}
		return who
	}
	b.Run("mutex", func(b *testing.B) {
		var mu sync.Mutex
		b.RunParallel(func(pb *testing.PB) {
			for pb.Next() {
				mu.Lock()
				runtime.KeepAlive(nearest())
				mu.Unlock()
			}
		})
	})
	b.Run("rwmutex", func(b *testing.B) {
		var mu sync.RWMutex
		b.RunParallel(func(pb *testing.PB) {
			for pb.Next() {
				mu.RLock()
				runtime.KeepAlive(nearest())
				mu.RUnlock()
			}
		})
	})
}

func filled() map[int]Position {
	m := make(map[int]Position, couriers)
	for i := range couriers {
		m[i] = Position{}
	}
	return m
}

func BenchmarkEvent(b *testing.B) {
	p := Position{52.0907, 5.1214}
	b.Run("new", func(b *testing.B) {
		b.ReportAllocs()
		for b.Loop() {
			if err := write(io.Discard, new(bytes.Buffer), 212, p); err != nil {
				b.Fatal(err)
			}
		}
	})
	b.Run("pool", func(b *testing.B) {
		b.ReportAllocs()
		e := NewEvents()
		for b.Loop() {
			if err := e.Write(io.Discard, 212, p); err != nil {
				b.Fatal(err)
			}
		}
	})
}
