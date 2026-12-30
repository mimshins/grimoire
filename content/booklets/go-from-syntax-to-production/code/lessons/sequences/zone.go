package sequences

import "iter"

// Zone is a part of the city. A zone may be divided into smaller ones.
type Zone struct {
	Name  string
	Parts []*Zone
}

// All returns the zone and everything in it, larger zones first.
func (z *Zone) All() iter.Seq[*Zone] {
	return func(yield func(*Zone) bool) { z.walk(yield) }
}

// walk reports whether the caller wants more.
func (z *Zone) walk(yield func(*Zone) bool) bool {
	if !yield(z) {
		return false
	}
	for _, part := range z.Parts {
		if !part.walk(yield) {
			return false
		}
	}
	return true
}
