package generic

import (
	"cmp"
	"slices"
)

// Index keeps values in the order of their keys. Values with equal keys stay in
// the order in which they were added. The zero Index is not usable. Make one
// with NewIndex or NewIndexFunc.
type Index[K, V any] struct {
	compare func(a, b K) int
	entries []entry[K, V]
}

type entry[K, V any] struct {
	key   K
	value V
}

// NewIndex returns an empty index for keys that < can compare.
func NewIndex[K cmp.Ordered, V any]() *Index[K, V] {
	return NewIndexFunc[K, V](cmp.Compare)
}

// NewIndexFunc returns an empty index that orders its keys by compare.
func NewIndexFunc[K, V any](compare func(a, b K) int) *Index[K, V] {
	return &Index[K, V]{compare: compare}
}

// Len returns the number of values.
func (x *Index[K, V]) Len() int { return len(x.entries) }

// Add puts a value in its place.
func (x *Index[K, V]) Add(key K, value V) {
	x.entries = slices.Insert(x.entries, x.behind(key), entry[K, V]{key, value})
}

// First returns the smallest key with its value, and false if there is none.
func (x *Index[K, V]) First() (K, V, bool) {
	if len(x.entries) == 0 {
		var none entry[K, V]
		return none.key, none.value, false
	}
	first := x.entries[0]
	return first.key, first.value, true
}

// TakeUpTo removes the values with a key of at most limit, and returns them in
// order.
func (x *Index[K, V]) TakeUpTo(limit K) []V {
	taken := make([]V, x.behind(limit))
	for i := range taken {
		taken[i] = x.entries[i].value
	}
	x.entries = slices.Delete(x.entries, 0, len(taken))
	return taken
}

// behind returns the position after the last entry with a key of at most key.
func (x *Index[K, V]) behind(key K) int {
	i, _ := slices.BinarySearchFunc(x.entries, key,
		func(e entry[K, V], key K) int {
			if x.compare(e.key, key) <= 0 {
				return -1
			}
			return 1
		})
	return i
}
