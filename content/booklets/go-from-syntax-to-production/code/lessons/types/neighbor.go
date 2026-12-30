//go:build broken

package types

// LeftWithNeighbor means that somebody next door has the food.
type LeftWithNeighbor struct{ Name string }

func (*LeftWithNeighbor) outcome() {}

// Withdrawn means that the restaurant canceled the order.
const Withdrawn State = Expired + 1
