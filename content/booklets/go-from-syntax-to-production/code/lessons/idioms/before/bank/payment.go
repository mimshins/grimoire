package bank

import "encoding/json/v2"

// Payment is one transfer.
type Payment struct {
	to     string
	amount string
}

// NewPayment returns an empty Payment.
func NewPayment() *Payment { return &Payment{} }

// GetTo returns the receiver.
func (p *Payment) GetTo() string { return p.to }

// SetTo sets the receiver.
func (p *Payment) SetTo(to string) *Payment {
	p.to = to
	return p
}

// GetAmount returns the amount.
func (p *Payment) GetAmount() string { return p.amount }

// SetAmount sets the amount.
func (p *Payment) SetAmount(amount string) *Payment {
	p.amount = amount
	return p
}

type wirePayment struct {
	To     string `json:"to"`
	Amount string `json:"amount"`
}

// MarshalJSON implements json.Marshaler.
func (p *Payment) MarshalJSON() ([]byte, error) {
	return json.Marshal(wirePayment{p.to, p.amount})
}
