// Package riders is the same small API after a round of changes.
package riders

import "time"

// Limit is how many offers a rider sees.
const Limit = 5

// ErrOffDuty is returned for a rider without a shift.
var ErrOffDuty error

// Rider is someone with a bike.
type Rider struct {
	ID    int
	Name  string
	Zones []string
}

// Config configures a Client.
type Config struct {
	Timeout time.Duration
	Retries int
}

// Store finds riders.
type Store interface {
	Find(id int) (Rider, error)
	All() ([]Rider, error)
}

// Client talks to the rider service.
type Client struct{}

// Offer offers an order to a rider.
func (c *Client) Offer(rider, order int) error { return nil }

// Withdraw takes an offer back.
func (c *Client) Withdraw(rider, order int) error { return nil }

// Nearby lists riders around a point.
func Nearby(lat, lng float64, meters ...int) []Rider { return nil }

// Wait returns how long an offer stands.
func Wait() time.Duration { return 20 * time.Second }
