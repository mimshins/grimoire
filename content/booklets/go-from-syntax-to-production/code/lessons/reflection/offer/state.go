// Package offer has the states of an offer and the zones of the city, with
// lists of both that a generator keeps complete.
package offer

//go:generate stringer -type=State -linecomment
//go:generate go run ../enumgen -type=State,Zone

// State says what became of an offer.
type State int

// The states of an offer. The zero value means that nobody set one.
const (
	Unknown   State = iota // unknown
	Open                   // open
	Withdrawn              // withdrawn
	Accepted               // accepted
	Declined               // declined
	Expired                // expired
)
