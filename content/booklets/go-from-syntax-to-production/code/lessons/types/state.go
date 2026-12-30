package types

import "fmt"

// State says what became of an offer.
type State int

// The states of an offer. The zero value means that nobody set one.
const (
	Unknown State = iota
	Open
	Accepted
	Declined
	Expired
)

func (s State) String() string {
	switch s {
	case Unknown:
		return "unknown"
	case Open:
		return "open"
	case Accepted:
		return "accepted"
	case Declined:
		return "declined"
	case Expired:
		return "expired"
	}
	return fmt.Sprintf("State(%d)", int(s))
}
