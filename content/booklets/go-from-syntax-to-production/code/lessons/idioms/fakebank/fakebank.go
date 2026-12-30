// Package fakebank is a bank for tests. It books payments, remembers keys, and
// fails when it is told to.
package fakebank

import (
	"encoding/json/v2"
	"fmt"
	"net/http"
	"sync"
)

// Bank answers POST /payments. Set the fields before the first request.
type Bank struct {
	// LoseAnswers is how many requests are booked and then never answered.
	LoseAnswers int
	// Status, unless it is 0, is the answer to every request, and nothing is
	// booked.
	Status int

	mu       sync.Mutex
	requests int
	booked   []string
	seen     map[string]string // the payment that came with a key
}

func (b *Bank) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.requests++
	if b.Status != 0 {
		http.Error(w, "closed", b.Status)
		return
	}
	var p struct {
		To     string `json:"to"`
		Amount string `json:"amount"`
	}
	key := r.Header.Get("Idempotency-Key")
	if err := json.UnmarshalRead(r.Body, &p); err != nil || key == "" {
		http.Error(w, "a payment needs a body and a key", http.StatusBadRequest)
		return
	}
	line := fmt.Sprintf("%s to %s", p.Amount, p.To)
	first, again := b.seen[key]
	if again && first != line {
		http.Error(w, "this key belongs to another payment",
			http.StatusUnprocessableEntity)
		return
	}
	if !again {
		if b.seen == nil {
			b.seen = map[string]string{}
		}
		b.seen[key] = line
		b.booked = append(b.booked, line)
	}
	if b.requests <= b.LoseAnswers {
		panic(http.ErrAbortHandler) // cuts the connection
	}
	w.WriteHeader(http.StatusCreated)
}

// Booked returns the payments that were made, in order.
func (b *Bank) Booked() []string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return append([]string(nil), b.booked...)
}

// Requests returns how many requests arrived.
func (b *Bank) Requests() int {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.requests
}
