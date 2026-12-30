package prom

import (
	"fmt"
	"net/http/httptest"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promhttp"
)

func Example() {
	reg := prometheus.NewRegistry()
	offers, err := NewOffers(reg)
	if err != nil {
		fmt.Println(err)
		return
	}
	offers.Answered("north", "accepted", 7*time.Second)
	offers.Answered("north", "accepted", 12*time.Second)

	page := httptest.NewRecorder()
	promhttp.HandlerFor(reg, promhttp.HandlerOpts{}).
		ServeHTTP(page, httptest.NewRequest("GET", "/metrics", nil))
	fmt.Print(page.Body)
	// Output:
	// # HELP dispatch_offer_wait_seconds Time between an offer and its answer.
	// # TYPE dispatch_offer_wait_seconds histogram
	// dispatch_offer_wait_seconds_bucket{outcome="accepted",zone="north",le="1"} 0
	// dispatch_offer_wait_seconds_bucket{outcome="accepted",zone="north",le="2"} 0
	// dispatch_offer_wait_seconds_bucket{outcome="accepted",zone="north",le="5"} 0
	// dispatch_offer_wait_seconds_bucket{outcome="accepted",zone="north",le="10"} 1
	// dispatch_offer_wait_seconds_bucket{outcome="accepted",zone="north",le="20"} 2
	// dispatch_offer_wait_seconds_bucket{outcome="accepted",zone="north",le="30"} 2
	// dispatch_offer_wait_seconds_bucket{outcome="accepted",zone="north",le="45"} 2
	// dispatch_offer_wait_seconds_bucket{outcome="accepted",zone="north",le="+Inf"} 2
	// dispatch_offer_wait_seconds_sum{outcome="accepted",zone="north"} 19
	// dispatch_offer_wait_seconds_count{outcome="accepted",zone="north"} 2
}
