package spans

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"go.opentelemetry.io/contrib/instrumentation/net/http/otelhttp"
	"go.opentelemetry.io/otel/codes"
	"go.opentelemetry.io/otel/propagation"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/sdk/trace/tracetest"
	"go.opentelemetry.io/otel/trace"
)

func TestSummary(t *testing.T) {
	for sql, want := range map[string]string{
		"SELECT id FROM orders WHERE id = $1 FOR UPDATE": "SELECT orders",
		"update offers SET status = 'closed'":            "UPDATE offers",
		"\n\tINSERT INTO positions (at) VALUES ($1)":     "INSERT positions",
		"begin": "BEGIN",
		"":      "postgresql",
	} {
		if got := summary(sql); got != want {
			t.Errorf("summary(%q) = %q, want %q", sql, got, want)
		}
	}
}

func TestQueriesLeavesTheMessageOut(t *testing.T) {
	kept := tracetest.NewInMemoryExporter()
	tracers := sdktrace.NewTracerProvider(sdktrace.WithSyncer(kept))
	queries := Queries{Tracer: tracers.Tracer("test")}

	ctx := queries.TraceQueryStart(t.Context(), nil, pgx.TraceQueryStartData{SQL: "SELECT 1"})
	queries.TraceQueryEnd(ctx, nil, pgx.TraceQueryEndData{Err: fmt.Errorf("find: %w",
		&pgconn.PgError{Code: "22P02", Message: `invalid input: "bram@example.com"`})})

	spans := kept.GetSpans()
	if len(spans) != 1 || spans[0].Status.Code != codes.Error {
		t.Fatalf("spans = %+v, want one with an error", spans)
	}
	if got := spans[0].Status.Description; got != "22P02" {
		t.Errorf("status = %q, want the code 22P02", got)
	}
	if text := fmt.Sprint(spans[0].Attributes); strings.Contains(text, "bram") ||
		!strings.Contains(text, "22P02") {
		t.Errorf("attributes = %s, want the code and no address", text)
	}
}

// This is what otelhttp writes down about the person behind a request.
func Example_caller() {
	kept := tracetest.NewInMemoryExporter()
	tracers := sdktrace.NewTracerProvider(sdktrace.WithSyncer(kept))
	server := otelhttp.NewHandler(http.NotFoundHandler(), "",
		otelhttp.WithTracerProvider(tracers))

	r := httptest.NewRequest("GET", "/track/MB4T7WQ2XJ5N6ZKC3RHVD5YAEL", nil)
	r.Header.Set("X-Forwarded-For", "203.0.113.7")
	r.Header.Set("User-Agent", "Mozilla/5.0 (iPhone)")
	server.ServeHTTP(httptest.NewRecorder(), r)

	for _, a := range kept.GetSpans()[0].Attributes {
		switch a.Key {
		case "client.address", "network.peer.address", "user_agent.original", "url.path":
			fmt.Printf("%s = %s\n", a.Key, a.Value.String())
		}
	}
	// Unordered output:
	// client.address = 203.0.113.7
	// network.peer.address = 192.0.2.1
	// user_agent.original = Mozilla/5.0 (iPhone)
	// url.path = /track/MB4T7WQ2XJ5N6ZKC3RHVD5YAEL
}

// ask calls a traced server from a traced client and reports whether both
// spans belong to one trace.
func ask(options ...otelhttp.Option) (header string, sameTrace bool, err error) {
	kept := tracetest.NewInMemoryExporter()
	tracers := sdktrace.NewTracerProvider(sdktrace.WithSyncer(kept))
	options = append(options, otelhttp.WithTracerProvider(tracers))

	show := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, r.Header.Get("Traceparent"))
	})
	dispatchd := httptest.NewServer(otelhttp.NewHandler(show, "", options...))
	defer dispatchd.Close()

	client := &http.Client{Transport: otelhttp.NewTransport(http.DefaultTransport, options...)}
	r, err := client.Get(dispatchd.URL)
	if err != nil {
		return "", false, err
	}
	body, err := io.ReadAll(r.Body)
	if err := errors.Join(err, r.Body.Close()); err != nil {
		return "", false, err
	}
	spans := kept.GetSpans()
	if len(spans) != 2 {
		return "", false, fmt.Errorf("%d spans, want 2", len(spans))
	}
	return string(body), spans[0].SpanContext.TraceID() == spans[1].SpanContext.TraceID(), nil
}

func Example_propagation() {
	header, sameTrace, err := ask()
	fmt.Printf("%d characters, same trace: %t, %v\n", len(header), sameTrace, err)

	header, sameTrace, err = ask(otelhttp.WithPropagators(propagation.TraceContext{}))
	fmt.Printf("%d characters, same trace: %t, %v\n", len(header), sameTrace, err)
	// Output:
	// 0 characters, same trace: false, <nil>
	// 55 characters, same trace: true, <nil>
}

func TestSampler(t *testing.T) {
	kept := tracetest.NewInMemoryExporter()
	tracers := sdktrace.NewTracerProvider(sdktrace.WithSyncer(kept),
		sdktrace.WithSampler(sdktrace.ParentBased(sdktrace.TraceIDRatioBased(0.1))))
	for range 10_000 {
		ctx, span := tracers.Tracer("test").Start(context.Background(), "request")
		_, query := tracers.Tracer("test").Start(ctx, "query")
		query.End()
		span.End()
	}
	if n := len(kept.GetSpans()); n%2 != 0 || n < 1600 || n > 2400 {
		t.Errorf("kept %d spans, want whole traces and about 2,000", n)
	}
}

// acquires adds spans for the time spent waiting for a connection.
type acquires struct{ Queries }

func (a acquires) TraceAcquireStart(
	ctx context.Context, _ *pgxpool.Pool, _ pgxpool.TraceAcquireStartData,
) context.Context {
	ctx, _ = a.Tracer.Start(ctx, "acquire connection")
	return ctx
}

func (acquires) TraceAcquireEnd(
	ctx context.Context, _ *pgxpool.Pool, data pgxpool.TraceAcquireEndData,
) {
	span := trace.SpanFromContext(ctx)
	if data.Err != nil {
		span.SetStatus(codes.Error, errorKind(data.Err))
	}
	span.End()
}

// Nobody listens on this port, so the acquisition fails, and its span says so.
func TestAcquires(t *testing.T) {
	kept := tracetest.NewInMemoryExporter()
	tracers := sdktrace.NewTracerProvider(sdktrace.WithSyncer(kept))
	config, err := pgxpool.ParseConfig("postgres://nobody@127.0.0.1:1/none")
	if err != nil {
		t.Fatal(err)
	}
	config.ConnConfig.Tracer = acquires{Queries{tracers.Tracer("pgx")}}
	db, err := pgxpool.NewWithConfig(t.Context(), config)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := db.Ping(t.Context()); err == nil {
		t.Fatal("somebody listens on port 1")
	}
	spans := kept.GetSpans()
	if len(spans) != 1 || spans[0].Name != "acquire connection" ||
		spans[0].Status.Code != codes.Error {
		t.Errorf("spans = %+v, want one failed acquisition", spans)
	}
}
