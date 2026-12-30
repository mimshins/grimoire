// Package spans connects pgx and slog to OpenTelemetry traces. It belongs to
// chapter 20.
package spans

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"go.opentelemetry.io/otel/codes"
	semconv "go.opentelemetry.io/otel/semconv/v1.45.0"
	"go.opentelemetry.io/otel/trace"
)

// Queries gives every query a span. It implements [pgx.QueryTracer].
type Queries struct{ Tracer trace.Tracer }

// TraceQueryStart implements [pgx.QueryTracer].
func (q Queries) TraceQueryStart(
	ctx context.Context, _ *pgx.Conn, data pgx.TraceQueryStartData,
) context.Context {
	name := summary(data.SQL)
	ctx, _ = q.Tracer.Start(ctx, name, trace.WithSpanKind(trace.SpanKindClient),
		trace.WithAttributes(semconv.DBSystemNamePostgreSQL,
			semconv.DBQuerySummary(name), semconv.DBQueryText(data.SQL)))
	return ctx
}

// TraceQueryEnd implements [pgx.QueryTracer].
func (Queries) TraceQueryEnd(
	ctx context.Context, _ *pgx.Conn, data pgx.TraceQueryEndData,
) {
	span := trace.SpanFromContext(ctx) // the one TraceQueryStart put there
	if data.Err != nil {
		kind := errorKind(data.Err)
		span.SetStatus(codes.Error, kind)
		span.SetAttributes(semconv.ErrorTypeKey.String(kind))
	}
	span.End()
}

// errorKind returns the code that Postgres gave an error, or the error's type.
// The message may quote an argument of the query, so it stays out.
func errorKind(err error) string {
	if pgErr, ok := errors.AsType[*pgconn.PgError](err); ok {
		return pgErr.Code
	}
	return fmt.Sprintf("%T", err)
}

// summary shortens a statement to its verb and first table: "SELECT orders".
func summary(sql string) string {
	words := strings.Fields(sql)
	if len(words) == 0 {
		return "postgresql"
	}
	verb := strings.ToUpper(words[0])
	for i, word := range words[:len(words)-1] {
		switch strings.ToUpper(word) {
		case "FROM", "INTO", "UPDATE":
			return verb + " " + words[i+1]
		}
	}
	return verb
}
