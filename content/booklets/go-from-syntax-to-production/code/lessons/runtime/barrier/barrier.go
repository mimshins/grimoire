// Package barrier has one line for which the compiler writes a write barrier.
package barrier

// Order is an order.
type Order struct{ ID int }

// Courier is a courier and the order they carry.
type Courier struct{ Carries *Order }

// Take gives the order to the courier.
func (c *Courier) Take(o *Order) { c.Carries = o }
