// Command otlp answers one request and sends its trace and its metrics to a
// collector. It belongs to chapter 20.
package main

import (
	"context"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"time"

	"go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/exporters/otlp/otlpmetric/otlpmetrichttp"
	"go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp"
	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stderr, nil))
	if err := run(context.Background(), logger); err != nil {
		logger.Error("otlp", "error", err)
		os.Exit(1)
	}
}

func run(ctx context.Context, logger *slog.Logger) error {
	otel.SetErrorHandler(otel.ErrorHandlerFunc(func(err error) {
		logger.Error("telemetry", "error", err)
	}))
	spans, err := otlptracehttp.New(ctx)
	if err != nil {
		return err
	}
	metrics, err := otlpmetrichttp.New(ctx)
	if err != nil {
		return err
	}
	tracers := sdktrace.NewTracerProvider(sdktrace.WithBatcher(spans))
	meters := sdkmetric.NewMeterProvider(
		sdkmetric.WithReader(sdkmetric.NewPeriodicReader(metrics)))

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	})
	request := httptest.NewRequest("GET", "/healthz", nil)
	request.Header.Set("User-Agent", "Mozilla/5.0 (iPhone)")
	otelhttp.NewHandler(mux, "otlp",
		otelhttp.WithTracerProvider(tracers),
		otelhttp.WithMeterProvider(meters),
	).ServeHTTP(httptest.NewRecorder(), request)

	flush(ctx, logger, "traces", tracers.Shutdown)
	flush(ctx, logger, "metrics", meters.Shutdown)
	return nil
}

func flush(
	ctx context.Context, logger *slog.Logger, what string,
	stop func(context.Context) error,
) {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	if err := stop(ctx); err != nil {
		logger.Error("flush", "what", what, "error", err)
		return
	}
	logger.Info("flushed", "what", what)
}
