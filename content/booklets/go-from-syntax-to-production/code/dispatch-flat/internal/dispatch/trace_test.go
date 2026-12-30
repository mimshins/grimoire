package dispatch

import (
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/sdk/trace/tracetest"
)

func TestTokenStaysOutOfTraces(t *testing.T) {
	// A closed pool: the handlers run, and fail, without a database.
	db, err := pgxpool.New(t.Context(), "postgres://unused/unused")
	if err != nil {
		t.Fatal(err)
	}
	db.Close()
	api := &API{
		Store:          NewStore(db, time.Now, Rules{}),
		Logger:         slog.New(slog.DiscardHandler),
		RequestTimeout: time.Second,
		Stopping:       t.Context(),
	}
	kept := tracetest.NewInMemoryExporter()
	traced := otelhttp.NewHandler(api.Handler(), "dispatchd", otelhttp.WithTracerProvider(
		sdktrace.NewTracerProvider(sdktrace.WithSyncer(kept))))

	const token = "K7QXN2M4RVH8C5TWY3PDA6JZBE"
	targets := []string{
		"/track/" + token,
		"/track/" + token + "/events",
		"/track/" + token + "/nothing",
		"/track/" + token + "?again=" + token,
		"/healthz?t=" + token,
		"//track/" + token, // the mux redirects this one
	}
	for _, target := range targets {
		r := httptest.NewRequest(http.MethodGet, "http://dispatch.test"+target, nil)
		traced.ServeHTTP(httptest.NewRecorder(), r)
	}

	spans := kept.GetSpans()
	if len(spans) != len(targets) {
		t.Fatalf("%d spans for %d requests", len(spans), len(targets))
	}
	for i, span := range spans {
		if strings.Contains(span.Name, token) {
			t.Errorf("%s: span name %q", targets[i], span.Name)
		}
		for _, a := range span.Attributes {
			if strings.Contains(a.Value.String(), token) {
				t.Errorf("%s: %s = %s", targets[i], a.Key, a.Value.String())
			}
		}
	}
}

// An address and a browser are a person. A trace needs neither.
func TestCallerStaysOutOfTraces(t *testing.T) {
	kept := tracetest.NewInMemoryExporter()
	api := &API{Logger: slog.New(slog.DiscardHandler), RequestTimeout: time.Second, Stopping: t.Context()}
	traced := otelhttp.NewHandler(api.Handler(), "dispatchd", otelhttp.WithTracerProvider(
		sdktrace.NewTracerProvider(sdktrace.WithSyncer(kept))))

	r := httptest.NewRequest(http.MethodGet, "/healthz", nil) // from 192.0.2.1
	r.Header.Set("X-Forwarded-For", "83.164.160.102")
	r.Header.Set("User-Agent", "Mozilla/5.0 (iPhone; Bram)")
	traced.ServeHTTP(httptest.NewRecorder(), r)

	for _, a := range kept.GetSpans()[0].Attributes {
		for _, private := range []string{"192.0.2.1", "83.164.160.102", "iPhone"} {
			if strings.Contains(a.Value.String(), private) {
				t.Errorf("%s = %s", a.Key, a.Value.String())
			}
		}
	}
}
