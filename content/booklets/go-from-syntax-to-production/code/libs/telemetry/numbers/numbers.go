// Package numbers measures offers with OpenTelemetry. It belongs to chapter 20.
package numbers

import (
	"context"
	"errors"
	"time"

	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/metric"
)

// Offers measures what happens to offers.
type Offers struct{ wait metric.Float64Histogram }

// NewOffers returns the metrics of offers. Every time the metrics are
// collected, it calls open to learn how many offers have no answer yet.
func NewOffers(
	meter metric.Meter, open func(context.Context) (int64, error),
) (*Offers, error) {
	wait, err := meter.Float64Histogram("dispatch.offer.wait",
		metric.WithUnit("s"),
		metric.WithDescription("Time between an offer and its answer."),
		metric.WithExplicitBucketBoundaries(1, 2, 5, 10, 20, 30, 45))
	_, gaugeErr := meter.Int64ObservableGauge("dispatch.offers.open",
		metric.WithUnit("{offer}"),
		metric.WithDescription("Offers without an answer."),
		metric.WithInt64Callback(func(ctx context.Context, o metric.Int64Observer) error {
			n, err := open(ctx)
			if err != nil {
				return err
			}
			o.Observe(n)
			return nil
		}))
	return &Offers{wait: wait}, errors.Join(err, gaugeErr)
}

// Answered records that an offer was accepted or expired.
func (o *Offers) Answered(
	ctx context.Context, zone, outcome string, wait time.Duration,
) {
	o.wait.Record(ctx, wait.Seconds(), metric.WithAttributes(
		attribute.String("zone", zone), attribute.String("outcome", outcome)))
}
