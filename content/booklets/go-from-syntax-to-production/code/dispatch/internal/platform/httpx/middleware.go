package httpx

import (
	"context"
	"crypto/rand"
	"errors"
	"log/slog"
	"net/http"
	"runtime/debug"
	"strings"
	"time"

	semconv "go.opentelemetry.io/otel/semconv/v1.45.0"
	"go.opentelemetry.io/otel/trace"
)

type requestIDKey struct{}

// Chain puts the middleware every request passes around next, which is the
// [http.ServeMux]: the route it chooses is what logs and traces show.
func Chain(logger *slog.Logger, next http.Handler) http.Handler {
	return withRequestID(logRequests(logger, recoverPanics(logger, hidePath(next))))
}

// withRequestID gives every request an ID, taking the caller's if it is short.
func withRequestID(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id := r.Header.Get("X-Request-ID")
		if id == "" || len(id) > 64 {
			id = rand.Text()
		}
		w.Header().Set("X-Request-ID", id)
		inner := r.WithContext(context.WithValue(r.Context(), requestIDKey{}, id))
		next.ServeHTTP(w, inner)
		// The mux wrote the route into the copy. Metrics read it from the original.
		r.Pattern = inner.Pattern
	})
}

func requestID(ctx context.Context) string {
	id, _ := ctx.Value(requestIDKey{}).(string)
	return id
}

type statusWriter struct {
	http.ResponseWriter
	status int
}

func (w *statusWriter) WriteHeader(status int) {
	w.status = status
	w.ResponseWriter.WriteHeader(status)
}

// Unwrap lets [http.ResponseController] reach the real writer.
func (w *statusWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

// logRequests logs the route and not the path, which may hold a tracking token.
func logRequests(logger *slog.Logger, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		recorder := &statusWriter{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(recorder, r)
		logger.InfoContext(r.Context(), "request",
			"request_id", requestID(r.Context()),
			"route", r.Pattern,
			"agent", r.UserAgent(),
			"status", recorder.status,
			"duration", time.Since(start))
	})
}

// recoverPanics keeps one broken request from taking the server down.
func recoverPanics(logger *slog.Logger, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			v := recover()
			if v == nil {
				return
			}
			if err, ok := v.(error); ok && errors.Is(err, http.ErrAbortHandler) {
				panic(v)
			}
			logger.ErrorContext(r.Context(), "panic",
				"request_id", requestID(r.Context()),
				"value", v, "stack", string(debug.Stack()))
			http.Error(w, "internal error", http.StatusInternalServerError)
		}()
		next.ServeHTTP(w, r)
	})
}

// withTimeout bounds the work done for one request.
func withTimeout(limit time.Duration, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), limit)
		defer cancel()
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

// Outlive returns a context that keeps the deadline of ctx and does not end when
// the client hangs up. A courier who loses reception while reporting a delivery
// has still made it.
func Outlive(ctx context.Context) (context.Context, context.CancelFunc) {
	deadline, ok := ctx.Deadline()
	ctx = context.WithoutCancel(ctx)
	if !ok {
		return context.WithCancel(ctx)
	}
	return context.WithDeadline(ctx, deadline)
}

// hidePath replaces the path in the span of a request by the route that mux
// chose, and drops the query, because either can hold a tracking token. It also
// empties who called.
func hidePath(mux http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			span := trace.SpanFromContext(r.Context())
			_, route, _ := strings.Cut(r.Pattern, " ") // "GET /track/{token}"
			// otelhttp also records who called, and with what. An address and a
			// browser are a person, and no question about latency needs them.
			span.SetAttributes(semconv.URLPath(route), semconv.ClientAddress(""),
				semconv.NetworkPeerAddress(""), semconv.UserAgentOriginal(""))
			if r.URL.RawQuery != "" {
				span.SetAttributes(semconv.URLQuery(""))
			}
		}()
		mux.ServeHTTP(w, r)
	})
}
