//go:build wireinject && !broken

package main

import (
	"example.com/libs/wiring/service"
	"github.com/google/wire"
)

func wireOffers(limits service.Limits) (*service.Offers, error) {
	wire.Build(
		service.NewClock,
		service.NewShifts,
		wire.Bind(new(service.Fleet), new(*service.Shifts)),
		service.NewOffers,
	)
	return nil, nil // Wire reads this function and never runs it
}
