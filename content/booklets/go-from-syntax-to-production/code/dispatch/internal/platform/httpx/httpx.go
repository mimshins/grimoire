// Package httpx is what the HTTP adapters share: handlers that return errors,
// JSON in and out, and middleware.
package httpx

import (
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"
	"time"
)

// maxBody is the largest request body a handler reads.
const maxBody = 64 << 10

// statusClientClosed is what nginx logs for a client that left before the
// answer. Nobody receives it; it is there for our logs and metrics.
const statusClientClosed = 499

// ErrBadRequest marks an error that is the caller's doing.
var ErrBadRequest = errors.New("invalid request")

// HandlerFunc is a handler that reports failure by returning it.
type HandlerFunc func(w http.ResponseWriter, r *http.Request) error

// StatusFunc gives the HTTP status of a module's own errors, and 0 for errors
// it does not know.
type StatusFunc func(error) int

// Router registers handlers on Mux.
type Router struct {
	Mux    *http.ServeMux
	Logger *slog.Logger
	// Timeout bounds the work done for one request.
	Timeout time.Duration
	// Auth checks bearer tokens. Without it, every request is anonymous.
	Auth Authenticator
}

// Handle registers h, bounded by the router's timeout.
func (rt Router) Handle(pattern string, status StatusFunc, h HandlerFunc) {
	rt.Mux.Handle(pattern, withTimeout(rt.Timeout, rt.adapt(status, h)))
}

// Stream registers a handler that may run for as long as the client listens.
func (rt Router) Stream(pattern string, status StatusFunc, h HandlerFunc) {
	rt.Mux.Handle(pattern, rt.adapt(status, h))
}

// adapt turns an error from h into a response, and logs the ones that are our
// fault.
func (rt Router) adapt(status StatusFunc, h HandlerFunc) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r, err := identify(rt.Auth, r)
		if err == nil {
			err = h(w, r)
		}
		if err == nil {
			return
		}
		// The client is gone and took the context with it. Not our failure.
		if errors.Is(err, context.Canceled) && errors.Is(r.Context().Err(), context.Canceled) {
			rt.Logger.InfoContext(r.Context(), "client hung up",
				"request_id", requestID(r.Context()))
			w.WriteHeader(statusClientClosed)
			return
		}
		if bad, ok := errors.AsType[*bodyError](err); ok {
			rt.Logger.InfoContext(r.Context(), "unreadable body",
				"request_id", requestID(r.Context()), "error", bad.cause)
		}
		code, message := statusOf(status, err), err.Error()
		// A 504 is our fault too, and only the log will say what was slow.
		if code >= http.StatusInternalServerError {
			rt.Logger.ErrorContext(r.Context(), "request failed",
				"request_id", requestID(r.Context()), "error", err)
		}
		switch code {
		case http.StatusInternalServerError:
			message = "internal error"
		case http.StatusGatewayTimeout:
			message = "this took too long"
		}
		if code == http.StatusUnauthorized {
			w.Header().Set("WWW-Authenticate", "Bearer")
		}
		// A stream that already started cannot change its status.
		if w.Header().Get("Content-Type") == "text/event-stream" {
			return
		}
		if err := Respond(w, code, map[string]string{"error": message}); err != nil {
			rt.Logger.DebugContext(r.Context(), "write error response", "error", err)
		}
	})
}

func statusOf(module StatusFunc, err error) int {
	if code := module(err); code != 0 {
		return code
	}
	var tooLarge *http.MaxBytesError
	switch {
	case errors.As(err, &tooLarge):
		return http.StatusRequestEntityTooLarge
	case errors.Is(err, ErrBadRequest):
		return http.StatusBadRequest
	case errors.Is(err, ErrUnauthenticated):
		return http.StatusUnauthorized
	case errors.Is(err, ErrForbidden):
		return http.StatusForbidden
	case errors.Is(err, ErrNotFound):
		return http.StatusNotFound
	case errors.Is(err, context.DeadlineExceeded):
		return http.StatusGatewayTimeout
	}
	return http.StatusInternalServerError
}

// Respond writes body as JSON.
func Respond(w http.ResponseWriter, status int, body any) error {
	// Encode first. After the status is sent there is no taking it back, and a
	// failure would leave a 200 with half a body.
	data, err := json.Marshal(body, json.Deterministic(true))
	if err != nil {
		// Not %w: whatever went wrong inside, it is our fault, a 500.
		return errors.New("encode response: " + err.Error())
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_, err = w.Write(data)
	return err
}

// Decode reads a JSON request body and refuses fields it does not know.
func Decode[T any](w http.ResponseWriter, r *http.Request) (T, error) {
	var v T
	body := http.MaxBytesReader(w, r.Body, maxBody)
	if err := json.UnmarshalRead(body, &v, json.RejectUnknownMembers(true)); err != nil {
		return v, &bodyError{message: explain(err), cause: err}
	}
	return v, nil
}

// PathID reads the {id} of the route.
func PathID(r *http.Request) (int64, error) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		return 0, fmt.Errorf("%w: id %q", ErrBadRequest, r.PathValue("id"))
	}
	return id, nil
}

// DryRun reports whether the caller asked to change nothing.
func DryRun(r *http.Request) bool { return r.URL.Query().Get("dry_run") == "true" }
