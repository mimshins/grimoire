package inside

import (
	"runtime"
	"sync"
	"weak"
)

// Outline is the border of a zone, thousands of points long.
type Outline struct{ Points [][2]float64 }

// Outlines shares outlines between everybody who uses one at the same time. It
// keeps none of them alive by itself.
type Outlines struct {
	draw func(zone string) *Outline

	mu  sync.Mutex // guards the field below
	use map[string]weak.Pointer[Outline]
}

// NewOutlines returns an empty Outlines that calls draw for a zone nobody is
// using. It holds a lock while draw runs, so draw must be quick.
func NewOutlines(draw func(zone string) *Outline) *Outlines {
	return &Outlines{draw: draw, use: make(map[string]weak.Pointer[Outline])}
}

// Get returns the outline of a zone.
func (o *Outlines) Get(zone string) *Outline {
	o.mu.Lock()
	defer o.mu.Unlock()
	if shared := o.use[zone].Value(); shared != nil {
		return shared
	}
	fresh := o.draw(zone)
	ref := weak.Make(fresh)
	o.use[zone] = ref
	runtime.AddCleanup(fresh, func(zone string) { o.forget(zone, ref) }, zone)
	return fresh
}

// forget removes ref, unless a newer outline has taken its place.
func (o *Outlines) forget(zone string, ref weak.Pointer[Outline]) {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.use[zone] == ref {
		delete(o.use, zone)
	}
}

// Len counts the zones that o remembers.
func (o *Outlines) Len() int {
	o.mu.Lock()
	defer o.mu.Unlock()
	return len(o.use)
}
