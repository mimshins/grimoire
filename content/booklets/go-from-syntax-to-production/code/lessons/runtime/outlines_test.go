package inside

import (
	"runtime"
	"testing"
	"time"
)

func TestOutlines(t *testing.T) {
	drawn := 0
	o := NewOutlines(func(string) *Outline {
		drawn++
		return &Outline{Points: make([][2]float64, 4000)}
	})

	a, b := o.Get("harbor"), o.Get("harbor")
	if a != b || drawn != 1 {
		t.Fatalf("same outline: %t, drawn %d times", a == b, drawn)
	}
	runtime.GC()
	if o.Get("harbor") != a {
		t.Error("the outline was replaced while somebody used it")
	}
	runtime.KeepAlive(a)

	// Nobody uses a or b from here on.
	for deadline := time.Now().Add(5 * time.Second); o.Len() > 0; {
		if time.Now().After(deadline) {
			t.Fatal("the entry is still there")
		}
		runtime.GC()
		time.Sleep(time.Millisecond)
	}
	o.Get("harbor")
	if drawn != 2 {
		t.Errorf("drawn %d times, want 2", drawn)
	}
}

func TestOutlinesForget(t *testing.T) {
	o := NewOutlines(func(string) *Outline { return new(Outline{Points: make([][2]float64, 1)}) })
	old := o.Get("harbor")
	ref := o.use["harbor"]
	delete(o.use, "harbor")
	fresh := o.Get("harbor")
	o.forget("harbor", ref) // late
	if o.Get("harbor") != fresh {
		t.Error("a late cleanup removed the new outline")
	}
	runtime.KeepAlive(old)
	runtime.KeepAlive(fresh)
}
