// Command withfx lets Fx work out the wiring when the program starts.
package main

import (
	"fmt"
	"log"

	"example.com/libs/wiring/service"
	"go.uber.org/fx"
)

func options() fx.Option {
	return fx.Options(
		fx.Supply(service.Limits{Couriers: 2}),
		fx.Provide(
			service.NewClock,
			fx.Annotate(service.NewShifts, fx.As(new(service.Fleet))),
			service.NewOffers,
		),
	)
}

func main() {
	app := fx.New(fx.NopLogger, options(), fx.Invoke(func(offers *service.Offers) {
		fmt.Println(offers.Next())
	}))
	if err := app.Err(); err != nil {
		log.Fatal(err)
	}
}
