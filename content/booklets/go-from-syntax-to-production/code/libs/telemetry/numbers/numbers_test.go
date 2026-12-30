package numbers

import (
	"context"
	"fmt"
	"testing"
	"time"

	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/metric"
	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	"go.opentelemetry.io/otel/sdk/metric/metricdata"
)

func collect(t testing.TB, reader sdkmetric.Reader) []metricdata.Metrics {
	t.Helper()
	var all metricdata.ResourceMetrics
	if err := reader.Collect(context.Background(), &all); err != nil {
		t.Fatal(err)
	}
	if len(all.ScopeMetrics) != 1 {
		t.Fatalf("%d scopes, want 1", len(all.ScopeMetrics))
	}
	return all.ScopeMetrics[0].Metrics
}

func TestOffers(t *testing.T) {
	reader := sdkmetric.NewManualReader()
	meters := sdkmetric.NewMeterProvider(sdkmetric.WithReader(reader))
	offers, err := NewOffers(meters.Meter("dispatch"),
		func(context.Context) (int64, error) { return 4, nil })
	if err != nil {
		t.Fatal(err)
	}
	offers.Answered(t.Context(), "north", "accepted", 7*time.Second)
	offers.Answered(t.Context(), "north", "accepted", 12*time.Second)
	offers.Answered(t.Context(), "north", "expired", 45*time.Second)

	for _, m := range collect(t, reader) {
		switch data := m.Data.(type) {
		case metricdata.Histogram[float64]:
			if len(data.DataPoints) != 2 {
				t.Errorf("%s has %d series, want 2", m.Name, len(data.DataPoints))
			}
		case metricdata.Gauge[int64]:
			if got := data.DataPoints[0].Value; got != 4 {
				t.Errorf("%s = %d, want 4", m.Name, got)
			}
		default:
			t.Errorf("unexpected %s", m.Name)
		}
	}
}

func Example_cardinality() {
	reader := sdkmetric.NewManualReader()
	meters := sdkmetric.NewMeterProvider(sdkmetric.WithReader(reader))
	accepted, err := meters.Meter("dispatch").Int64Counter("dispatch.offers.accepted")
	if err != nil {
		fmt.Println(err)
		return
	}
	for order := range 5_000 {
		accepted.Add(context.Background(), 1,
			metric.WithAttributes(attribute.Int("order_id", 1_039_000+order)))
	}

	var all metricdata.ResourceMetrics
	if err := reader.Collect(context.Background(), &all); err != nil {
		fmt.Println(err)
		return
	}
	points := all.ScopeMetrics[0].Metrics[0].Data.(metricdata.Sum[int64]).DataPoints
	fmt.Println(len(points), "series")
	for _, p := range points {
		if p.Attributes.HasValue("otel.metric.overflow") {
			fmt.Println(p.Value, "orders in the series called overflow")
		}
	}
	// Output:
	// 2000 series
	// 3001 orders in the series called overflow
}
