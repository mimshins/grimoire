// Package cost measures what one log line costs. It belongs to chapter 20.
package cost

import (
	"context"
	"io"
	"log"
	"log/slog"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/rs/zerolog"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/metric"
	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/sdk/trace/tracetest"
	"go.opentelemetry.io/otel/trace"
	"go.uber.org/zap"
	"go.uber.org/zap/zapcore"
)

const (
	id    = "7KQ2M4RVH8C5TWY3PDA6JZBEXN"
	route = "POST /offers/{id}/accept"
	took  = 4210 * time.Microsecond
)

// loggers write the same request line, each in its own way.
var loggers = []struct {
	name string
	line func(io.Writer) func()
}{
	{"log.Printf", func(w io.Writer) func() {
		l := log.New(w, "", log.LstdFlags)
		return func() {
			l.Printf("request request_id=%s route=%q status=%d duration=%s", id, route, 200, took)
		}
	}},
	{"slog-off", func(w io.Writer) func() {
		l := slog.New(slog.NewJSONHandler(w, nil))
		return func() {
			l.DebugContext(context.Background(), "request",
				"request_id", id, "route", route, "status", 200, "duration", took)
		}
	}},
	{"slog-text", func(w io.Writer) func() {
		l := slog.New(slog.NewTextHandler(w, nil))
		return func() {
			l.InfoContext(context.Background(), "request",
				"request_id", id, "route", route, "status", 200, "duration", took)
		}
	}},
	{"slog", func(w io.Writer) func() {
		l := slog.New(slog.NewJSONHandler(w, nil))
		return func() {
			l.InfoContext(context.Background(), "request",
				"request_id", id, "route", route, "status", 200, "duration", took)
		}
	}},
	{"slog-LogAttrs", func(w io.Writer) func() {
		l := slog.New(slog.NewJSONHandler(w, nil))
		return func() {
			l.LogAttrs(context.Background(), slog.LevelInfo, "request",
				slog.String("request_id", id), slog.String("route", route),
				slog.Int("status", 200), slog.Duration("duration", took))
		}
	}},
	{"zap", func(w io.Writer) func() {
		l := zap.New(zapcore.NewCore(
			zapcore.NewJSONEncoder(zap.NewProductionEncoderConfig()),
			zapcore.Lock(zapcore.AddSync(w)), zap.InfoLevel))
		return func() {
			l.Info("request",
				zap.String("request_id", id), zap.String("route", route),
				zap.Int("status", 200), zap.Duration("duration", took))
		}
	}},
	{"zerolog", func(w io.Writer) func() {
		l := zerolog.New(zerolog.SyncWriter(w)).With().Timestamp().Logger()
		return func() {
			l.Info().Str("request_id", id).Str("route", route).
				Int("status", 200).Dur("duration", took).Msg("request")
		}
	}},
}

func BenchmarkDiscard(b *testing.B) {
	for _, l := range loggers {
		b.Run(l.name, func(b *testing.B) {
			line := l.line(struct{ io.Writer }{io.Discard})
			b.ReportAllocs()
			for b.Loop() {
				line()
			}
		})
	}
}

func BenchmarkFile(b *testing.B) {
	for _, l := range loggers {
		b.Run(l.name, func(b *testing.B) {
			file, err := os.Create(filepath.Join(b.TempDir(), "log"))
			if err != nil {
				b.Fatal(err)
			}
			defer file.Close()
			line := l.line(file)
			for b.Loop() {
				line()
			}
		})
	}
}

// BenchmarkFileParallel lets four goroutines share one logger and one file.
func BenchmarkFileParallel(b *testing.B) {
	for _, l := range loggers {
		b.Run(l.name, func(b *testing.B) {
			file, err := os.Create(filepath.Join(b.TempDir(), "log"))
			if err != nil {
				b.Fatal(err)
			}
			defer file.Close()
			line := l.line(file)
			b.RunParallel(func(pb *testing.PB) {
				for pb.Next() {
					line()
				}
			})
		})
	}
}

// BenchmarkSignals measures the other two signals, without an exporter behind.
func BenchmarkSignals(b *testing.B) {
	ctx := context.Background()
	b.Run("histogram", func(b *testing.B) {
		meters := sdkmetric.NewMeterProvider(sdkmetric.WithReader(sdkmetric.NewManualReader()))
		wait, err := meters.Meter("cost").Float64Histogram("wait")
		if err != nil {
			b.Fatal(err)
		}
		b.ReportAllocs()
		for b.Loop() {
			wait.Record(ctx, took.Seconds(), metric.WithAttributes(
				attribute.String("route", route), attribute.Int("status", 200)))
		}
	})
	for name, sampler := range map[string]sdktrace.Sampler{
		"span-kept":    sdktrace.AlwaysSample(),
		"span-dropped": sdktrace.NeverSample(),
	} {
		b.Run(name, func(b *testing.B) {
			tracer := sdktrace.NewTracerProvider(sdktrace.WithSampler(sampler),
				sdktrace.WithBatcher(tracetest.NewNoopExporter())).Tracer("cost")
			b.ReportAllocs()
			for b.Loop() {
				_, span := tracer.Start(ctx, "request", trace.WithAttributes(
					attribute.String("route", route), attribute.Int("status", 200)))
				span.End()
			}
		})
	}
}
