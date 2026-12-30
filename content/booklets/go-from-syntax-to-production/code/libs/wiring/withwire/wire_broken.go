//go:build wireinject && broken

package main

import (
	"example.com/libs/wiring/service"
	"github.com/google/wire"
)

// Nobody provides a Fleet.
func wireOffers(limits service.Limits) (*service.Offers, error) {
	wire.Build(service.NewClock, service.NewOffers)
	return nil, nil
}
