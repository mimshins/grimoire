// Package telemetry sets up logs, metrics and traces.
package telemetry

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"sync"
	"time"

	"go.opentelemetry.io/otel/exporters/stdout/stdoutmetric"
	"go.opentelemetry.io/otel/exporters/stdout/stdouttrace"
	"go.opentelemetry.io/otel/metric"
	metricnoop "go.opentelemetry.io/otel/metric/noop"
	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/trace"
	tracenoop "go.opentelemetry.io/otel/trace/noop"
)

// Telemetry holds what a program needs to report on itself.
type Telemetry struct {
	Logger *slog.Logger
	Tracer trace.TracerProvider
	Meter  metric.MeterProvider

	shutdown []func(context.Context) error
}

// New returns telemetry that logs JSON to logs. With exporter "stdout", traces
// and metrics are written to out; with "none" they are dropped.
func New(exporter string, logs, out io.Writer) (*Telemetry, error) {
	t := &Telemetry{
		Logger: slog.New(slog.NewJSONHandler(logs, nil)),
		Tracer: tracenoop.NewTracerProvider(),
		Meter:  metricnoop.NewMeterProvider(),
	}
	if exporter == "none" {
		return t, nil
	}
	spans, err := stdouttrace.New(stdouttrace.WithWriter(out))
	if err != nil {
		return nil, fmt.Errorf("trace exporter: %w", err)
	}
	metrics, err := stdoutmetric.New(stdoutmetric.WithWriter(out))
	if err != nil {
		return nil, fmt.Errorf("metric exporter: %w", err)
	}
	tracers := sdktrace.NewTracerProvider(sdktrace.WithBatcher(spans))
	meters := sdkmetric.NewMeterProvider(
		sdkmetric.WithReader(sdkmetric.NewPeriodicReader(metrics)))
	t.Tracer, t.Meter = tracers, meters
	t.shutdown = []func(context.Context) error{tracers.Shutdown, meters.Shutdown}
	return t, nil
}

// flushTimeout is how long one provider may take to send what it still holds.
const flushTimeout = 5 * time.Second

// Shutdown sends what is still buffered. The providers flush side by side, so
// that one with a dead collector does not use up the time of the others. A
// failure is logged and not returned: losing the last spans is no reason for a
// program to exit with an error.
func (t *Telemetry) Shutdown(ctx context.Context) {
	var wg sync.WaitGroup
	for _, stop := range t.shutdown {
		wg.Go(func() {
			ctx, cancel := context.WithTimeout(ctx, flushTimeout)
			defer cancel()
			if err := stop(ctx); err != nil {
				t.Logger.ErrorContext(ctx, "flush telemetry", "error", err)
			}
		})
	}
	wg.Wait()
}
