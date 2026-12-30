package offer

// Zone is a part of the city.
type Zone string

// The zones of the city.
const (
	North   Zone = "north"
	Harbor  Zone = "harbor"
	OldTown Zone = "old town"
)

func (z Zone) String() string { return string(z) }
