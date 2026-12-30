package httpx

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestRouter(t *testing.T) {
	mux := http.NewServeMux()
	router := Router{Mux: mux, Logger: slog.New(slog.DiscardHandler), Timeout: time.Second}
	ours := errors.New("ours")
	status := func(err error) int {
		if errors.Is(err, ours) {
			return http.StatusTeapot
		}
		return 0
	}
	router.Handle("POST /echo", status, func(w http.ResponseWriter, r *http.Request) error {
		body, err := Decode[struct{ Name string }](w, r)
		switch {
		case err != nil:
			return err
		case body.Name == "ours":
			return ours
		case body.Name == "bug":
			return errors.New("secret detail")
		case body.Name == "panic":
			panic("boom")
		}
		return Respond(w, http.StatusOK, body)
	})
	server := httptest.NewTestServer(t, Chain(slog.New(slog.DiscardHandler), mux))

	for body, want := range map[string]int{
		`{"Name":"a"}`:     http.StatusOK,
		`{"Name":"ours"}`:  http.StatusTeapot,
		`{"Name":"bug"}`:   http.StatusInternalServerError,
		`{"Name":"panic"}`: http.StatusInternalServerError,
		`{"Nmae":"a"}`:     http.StatusBadRequest,
		`{"Name":"` + strings.Repeat("a", maxBody) + `"}`: http.StatusRequestEntityTooLarge,
	} {
		resp, err := server.Client().Post("http://example.test/echo", "application/json",
			strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		_ = resp.Body.Close()
		if resp.StatusCode != want || resp.Header.Get("X-Request-ID") == "" {
			t.Errorf("%.20s: status %d, want %d", body, resp.StatusCode, want)
		}
	}
}

// The metrics are named after the route, and they are measured outside.
func TestRequestIDPassesTheRouteOut(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /orders/{id}", func(http.ResponseWriter, *http.Request) {})
	r := httptest.NewRequest("GET", "/orders/1039412", nil)
	withRequestID(mux).ServeHTTP(httptest.NewRecorder(), r)
	if want := "GET /orders/{id}"; r.Pattern != want {
		t.Errorf("Pattern = %q, want %q", r.Pattern, want)
	}
}

func TestHangUpIsNotOurFailure(t *testing.T) {
	var logged strings.Builder
	logger := slog.New(slog.NewTextHandler(&logged, nil))
	mux := http.NewServeMux()
	router := Router{Mux: mux, Logger: logger, Timeout: time.Second}
	router.Handle("GET /slow", func(error) int { return 0 },
		func(_ http.ResponseWriter, r *http.Request) error {
			return fmt.Errorf("query: %w", r.Context().Err())
		})
	gone, cancel := context.WithCancel(t.Context())
	cancel()
	r := httptest.NewRequestWithContext(gone, "GET", "/slow", nil)
	Chain(logger, mux).ServeHTTP(httptest.NewRecorder(), r)

	log := logged.String()
	if !strings.Contains(log, "client hung up") || !strings.Contains(log, "status=499") ||
		strings.Contains(log, "level=ERROR") {
		t.Errorf("log = %s", log)
	}
}

func TestUnencodableAnswerIsA500(t *testing.T) {
	var logged strings.Builder
	mux := http.NewServeMux()
	router := Router{Mux: mux, Logger: slog.New(slog.NewTextHandler(&logged, nil)), Timeout: time.Second}
	router.Handle("GET /nan", func(error) int { return 0 },
		func(w http.ResponseWriter, _ *http.Request) error {
			return Respond(w, http.StatusOK, map[string]any{"meters": math.NaN()})
		})
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest("GET", "/nan", nil))

	if w.Code != http.StatusInternalServerError || w.Body.String() != `{"error":"internal error"}` {
		t.Errorf("answer %d %s", w.Code, w.Body)
	}
	if !strings.Contains(logged.String(), "encode response") {
		t.Errorf("log = %s", &logged)
	}
}

func TestTimeoutLogsItsCause(t *testing.T) {
	var logged strings.Builder
	mux := http.NewServeMux()
	router := Router{Mux: mux, Logger: slog.New(slog.NewTextHandler(&logged, nil)), Timeout: time.Second}
	router.Handle("GET /slow", func(error) int { return 0 },
		func(http.ResponseWriter, *http.Request) error {
			return fmt.Errorf("list shifts: %w", context.DeadlineExceeded)
		})
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest("GET", "/slow", nil))

	if w.Code != http.StatusGatewayTimeout || !strings.Contains(logged.String(), "list shifts") ||
		strings.Contains(w.Body.String(), "list shifts") {
		t.Errorf("answer %d %s, log %s", w.Code, w.Body, &logged)
	}
}
