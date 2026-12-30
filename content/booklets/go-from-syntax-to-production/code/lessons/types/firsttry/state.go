package firsttry

// State says what became of an offer.
type State int

// The states of an offer.
const (
	Accepted State = iota
	Declined
	Expired
)

// Offer is one order, offered to one courier.
type Offer struct {
	Order, Courier int
	State          State
}
