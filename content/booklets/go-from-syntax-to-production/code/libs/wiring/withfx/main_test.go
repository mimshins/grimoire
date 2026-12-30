package main

import (
	"strings"
	"testing"

	"example.com/libs/wiring/service"
	"go.uber.org/fx"
)

func use(*service.Offers) {}

func TestWiring(t *testing.T) {
	if err := fx.ValidateApp(options(), fx.Invoke(use)); err != nil {
		t.Error(err)
	}
}

// TestMissingFleet shows what a forgotten constructor looks like. The compiler
// has no objection to it.
func TestMissingFleet(t *testing.T) {
	err := fx.ValidateApp(
		fx.Supply(service.Limits{Couriers: 2}),
		fx.Provide(service.NewClock, service.NewOffers),
		fx.Invoke(use),
	)
	if err == nil || !strings.Contains(err.Error(), "missing type: service.Fleet") {
		t.Errorf("ValidateApp = %v", err)
	}
	t.Log(err)
}
