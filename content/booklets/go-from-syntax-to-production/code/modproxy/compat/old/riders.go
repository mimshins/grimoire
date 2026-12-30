// Package riders is a small API before a round of changes.
package riders

import "time"

// Limit is how many offers a rider sees.
const Limit = 3

// ErrOffDuty is returned for a rider without a shift.
var ErrOffDuty error

// Rider is someone with a bike.
type Rider struct {
	ID   int
	Name string
}

// Config configures a Client.
type Config struct{ Timeout time.Duration }

// Store finds riders.
type Store interface{ Find(id int) (Rider, error) }

// Client talks to the rider service.
type Client struct{}

// Offer offers an order to a rider.
func (c *Client) Offer(rider, order int) error { return nil }

// Nearby lists riders around a point.
func Nearby(lat, lng float64) []Rider { return nil }

// Rename changes a name.
func Rename(id int, name string) {}

// Wait returns how long an offer stands.
func Wait() time.Duration { return 50 * time.Second }
