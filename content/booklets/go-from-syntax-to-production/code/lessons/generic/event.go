package generic

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
)

// Event says what happened, with details that depend on its kind.
type Event struct {
	Kind string         `json:"kind"`
	Body jsontext.Value `json:"body"`
}

// Decode reads the body as a T.
func (e Event) Decode[T any]() (T, error) {
	var body T
	if err := json.Unmarshal(e.Body, &body); err != nil {
		var zero T
		return zero, fmt.Errorf("decoding the body of %s: %w", e.Kind, err)
	}
	return body, nil
}

// Accepted is the body of the event that a courier took an order.
type Accepted struct {
	Order   OrderID   `json:"order"`
	Courier CourierID `json:"courier"`
}

// Message is anything that carries JSON.
type Message interface{ Payload() []byte }

// Payload returns the body as it arrived.
func (e Event) Payload() []byte { return e.Body }

// DecodeMessage reads the payload of m as a T.
func DecodeMessage[T any](m Message) (T, error) {
	var body T
	if err := json.Unmarshal(m.Payload(), &body); err != nil {
		var zero T
		return zero, fmt.Errorf("decoding a message: %w", err)
	}
	return body, nil
}

// Source hands out one T after another.
type Source[T any] interface{ Next() (T, error) }
