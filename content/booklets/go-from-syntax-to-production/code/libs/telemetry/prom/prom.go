// Package prom measures offers with the Prometheus client. It belongs to
// chapter 20.
package prom

import (
	"time"

	"github.com/prometheus/client_golang/prometheus"
)

// Offers measures what happens to offers.
type Offers struct{ wait *prometheus.HistogramVec }

// NewOffers returns the metrics of offers, registered with reg.
func NewOffers(reg prometheus.Registerer) (*Offers, error) {
	wait := prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name:    "dispatch_offer_wait_seconds",
		Help:    "Time between an offer and its answer.",
		Buckets: []float64{1, 2, 5, 10, 20, 30, 45},
	}, []string{"zone", "outcome"})
	return &Offers{wait: wait}, reg.Register(wait)
}

// Answered records that an offer was accepted or expired.
func (o *Offers) Answered(zone, outcome string, wait time.Duration) {
	o.wait.WithLabelValues(zone, outcome).Observe(wait.Seconds())
}
