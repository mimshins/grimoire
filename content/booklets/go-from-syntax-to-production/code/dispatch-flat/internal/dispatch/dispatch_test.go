package dispatch

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"math"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"example.com/money"
	"github.com/google/go-cmp/cmp"
)

func eur(minor int64) money.Amount { return money.New(minor, money.EUR) }

func TestPreviousWeek(t *testing.T) {
	for now, want := range map[string]string{
		"2027-01-12T18:40:00Z": "2027-01-04",
		"2027-01-11T00:00:00Z": "2027-01-04", // Monday: last week just ended
		"2027-01-17T23:59:59Z": "2027-01-04", // Sunday: this week has not
		"2027-01-18T00:00:00Z": "2027-01-11",
	} {
		at, err := time.Parse(time.RFC3339, now)
		if err != nil {
			t.Fatal(err)
		}
		if got := PreviousWeek(at).String(); got != want {
			t.Errorf("PreviousWeek(%s) = %s, want %s", now, got, want)
		}
	}
	if _, err := ParseWeek("2027-01-12"); err == nil {
		t.Error("a Tuesday was accepted as a week")
	}
}

func TestNearest(t *testing.T) {
	offers := []Offer{{CourierID: 3, Meters: 90}, {CourierID: 2, Meters: 40}, {CourierID: 1, Meters: 90}}
	want := []Offer{{CourierID: 2, Meters: 40}, {CourierID: 1, Meters: 90}}
	if diff := cmp.Diff(want, nearest(offers, 2)); diff != "" {
		t.Errorf("nearest (-want +got):\n%s", diff)
	}
}

func TestPayoutsShareATipByDistance(t *testing.T) {
	lines, err := payLines([]leg{
		{orderID: 1, courierID: 7, meters: 2000, tip: eur(500)},
		{orderID: 2, courierID: 7, meters: 1000, tip: eur(100)},
		{orderID: 2, courierID: 8, meters: 2000, tip: eur(100)},
	})
	if err != nil {
		t.Fatal(err)
	}
	got, err := totals(lines)
	if err != nil {
		t.Fatal(err)
	}
	want := []Payout{
		{CourierID: 7, Deliveries: 2, Fees: eur(880), Tips: eur(534), Total: eur(1414)},
		{CourierID: 8, Deliveries: 1, Fees: eur(470), Tips: eur(66), Total: eur(536)},
	}
	if diff := cmp.Diff(want, got, cmp.AllowUnexported(money.Amount{})); diff != "" {
		t.Errorf("payouts (-want +got):\n%s", diff)
	}
}

// The metrics are named after the route, and they are measured outside.
func TestRequestIDPassesTheRouteOut(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /orders/{id}", func(http.ResponseWriter, *http.Request) {})
	r := httptest.NewRequest("GET", "/orders/1039412", nil)
	requestID(mux).ServeHTTP(httptest.NewRecorder(), r)
	if want := "GET /orders/{id}"; r.Pattern != want {
		t.Errorf("Pattern = %q, want %q", r.Pattern, want)
	}
}

func TestUnencodableAnswerIsA500(t *testing.T) {
	var logged strings.Builder
	a := &API{Logger: slog.New(slog.NewTextHandler(&logged, nil))}
	w := httptest.NewRecorder()
	a.handle(func(w http.ResponseWriter, _ *http.Request) error {
		return respond(w, http.StatusOK, map[string]any{"meters": math.NaN()})
	}).ServeHTTP(w, httptest.NewRequest("GET", "/", nil))

	if body, _ := io.ReadAll(w.Body); w.Code != http.StatusInternalServerError ||
		string(body) != `{"error":"internal error"}` {
		t.Errorf("answer %d %s", w.Code, body)
	}
	if !strings.Contains(logged.String(), "encode response") {
		t.Errorf("log = %s", &logged)
	}
}

func TestTimeoutLogsItsCause(t *testing.T) {
	var logged strings.Builder
	a := &API{Logger: slog.New(slog.NewTextHandler(&logged, nil))}
	w := httptest.NewRecorder()
	a.handle(func(http.ResponseWriter, *http.Request) error {
		return fmt.Errorf("list shifts: %w", context.DeadlineExceeded)
	}).ServeHTTP(w, httptest.NewRequest("GET", "/shifts", nil))

	if w.Code != http.StatusGatewayTimeout || !strings.Contains(logged.String(), "list shifts") ||
		strings.Contains(w.Body.String(), "list shifts") {
		t.Errorf("answer %d %s, log %s", w.Code, w.Body, &logged)
	}
}
