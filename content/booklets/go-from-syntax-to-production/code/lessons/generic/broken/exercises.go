//go:build broken

package broken

func keys[K, V any](m map[K]V) []K { // ERROR: invalid map key type K (missing comparable constraint)
	list := make([]K, 0, len(m))
	for k := range m {
		list = append(list, k)
	}
	return list
}

type counter struct{ n int }

func (c *counter) Reset() { c.n = 0 }

type resetter interface{ Reset() }

func resetAll[T resetter](list []T) {
	for _, r := range list {
		r.Reset()
	}
}

func exercises() {
	resetAll([]counter{{3}, {4}}) // ERROR: T (type counter) does not satisfy resetter (method Reset has pointer receiver)
}
