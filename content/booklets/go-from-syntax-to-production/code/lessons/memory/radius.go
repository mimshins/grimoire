package memory

import "sync/atomic"

// Radius says how far to look for a courier, in meters, for each zone.
type Radius struct {
	current atomic.Pointer[map[string]int]
}

// NewRadius starts with the given table, which must not change afterwards.
func NewRadius(table map[string]int) *Radius {
	r := &Radius{}
	r.Replace(table)
	return r
}

// In returns the radius for a zone.
func (r *Radius) In(zone string) int { return (*r.current.Load())[zone] }

// Replace installs a new table, which must not change afterwards.
func (r *Radius) Replace(table map[string]int) { r.current.Store(&table) }
