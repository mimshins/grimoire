// Package app is the whole service: it connects the modules to each other and
// to the outside.
package app

import (
	"context"
	"crypto/rand"
	"errors"

	"example.com/dispatch/internal/access"
	"example.com/dispatch/internal/config"
	"example.com/dispatch/internal/offers"
	"example.com/dispatch/internal/payouts"
	"example.com/dispatch/internal/shifts"
	"example.com/dispatch/internal/telemetry"
	"example.com/dispatch/internal/tracking"
)

// Repositories is where the modules keep their data.
type Repositories struct {
	Shifts   shifts.Repository
	Offers   offers.Repository
	Tracking tracking.Repository
	Payouts  payouts.Repository
	Access   access.Repository
}

// Deps is what the service needs from outside.
type Deps struct {
	Config       config.Config
	Repositories Repositories
	Telemetry    *telemetry.Telemetry
	// Ping reports whether the storage answers.
	Ping func(context.Context) error
}

// App is the wired service.
type App struct {
	deps     Deps
	shifts   *shifts.Service
	offers   *offers.Service
	tracking *tracking.Service
	payouts  *payouts.Service
	access   *access.Service
}

// Wire builds the modules and hands each what it asks of the others.
func Wire(d Deps) (*App, error) {
	if d.Telemetry == nil || d.Ping == nil {
		return nil, errors.New("app: Telemetry and Ping are required")
	}
	now := d.Config.Clock()
	a := &App{deps: d}
	var err error

	a.shifts, err = shifts.New(shifts.Deps{Repository: d.Repositories.Shifts, Now: now})
	if err != nil {
		return nil, err
	}
	// Offers and tracking need each other: tracking asks offers about orders,
	// and offers asks tracking where couriers are. The adapter for the fleet
	// reads a.tracking when it is called, by which time it is set.
	a.offers, err = offers.New(offers.Deps{
		Repository: d.Repositories.Offers,
		Fleet:      fleet{a},
		Now:        now,
		NewToken:   rand.Text,
		Couriers:   d.Config.OfferCouriers,
		TTL:        d.Config.OfferTTL,
	})
	if err != nil {
		return nil, err
	}
	a.tracking, err = tracking.New(tracking.Deps{
		Repository: d.Repositories.Tracking,
		Deliveries: deliveries{a.offers},
		Duty:       a.shifts,
		Now:        now,
		Poll:       d.Config.Poll,
		Heartbeat:  d.Config.Heartbeat,
	})
	if err != nil {
		return nil, err
	}
	a.payouts, err = payouts.New(payouts.Deps{
		Repository: d.Repositories.Payouts,
		Legs:       legs{a.offers},
		Now:        now,
	})
	if err != nil {
		return nil, err
	}
	a.access, err = access.New(access.Deps{
		Repository: d.Repositories.Access,
		Now:        now,
		StaffToken: string(d.Config.StaffToken),
		SessionTTL: d.Config.SessionTTL,
	})
	if err != nil {
		return nil, err
	}
	return a, nil
}
