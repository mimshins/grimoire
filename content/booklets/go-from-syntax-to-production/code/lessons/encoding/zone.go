package encoding

import "fmt"

// Zone is a part of the city.
type Zone string

// The zones of the city.
const (
	North   Zone = "north"
	Harbor  Zone = "harbor"
	OldTown Zone = "old town"
)

// ParseZone returns the zone with that name.
func ParseZone(name string) (Zone, error) {
	switch z := Zone(name); z {
	case North, Harbor, OldTown:
		return z, nil
	}
	return "", fmt.Errorf("no zone is called %q", name)
}

// UnmarshalText implements [encoding.TextUnmarshaler].
func (z *Zone) UnmarshalText(text []byte) error {
	parsed, err := ParseZone(string(text))
	if err != nil {
		return err
	}
	*z = parsed
	return nil
}
