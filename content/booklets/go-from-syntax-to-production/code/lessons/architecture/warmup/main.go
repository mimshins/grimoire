//go:build broken

// Command warmup looks up the couriers once, early, so that the first order of
// the evening doesn't have to wait for them.
package main

import "fmt"

// Tracking knows where couriers were last seen.
type Tracking struct{ seen []string }

// Seen lists the couriers with a recent position.
func (t *Tracking) Seen() []string { return t.seen }

// Fleet is what offers asks about couriers.
type Fleet interface{ Near() []string }

// Offers decides who is asked first.
type Offers struct{ near []string }

// NewOffers returns Offers with its couriers ready.
func NewOffers(fleet Fleet) *Offers { return &Offers{near: fleet.Near()} }

// First returns the courier who gets the next order.
func (o *Offers) First() string { return o.near[0] }

// App is the wired service.
type App struct {
	offers   *Offers
	tracking *Tracking
}

type fleet struct{ app *App }

func (f fleet) Near() []string { return f.app.tracking.Seen() }

func main() {
	a := &App{}
	a.offers = NewOffers(fleet{a})
	a.tracking = &Tracking{seen: []string{"Aya", "Joost"}}
	fmt.Println(a.offers.First())
}
