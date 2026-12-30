package app_test

import (
	"context"
	"encoding/json/v2"
	"io"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"

	"example.com/dispatch/internal/access"
	accessmem "example.com/dispatch/internal/access/memory"
	"example.com/dispatch/internal/app"
	"example.com/dispatch/internal/config"
	offersmem "example.com/dispatch/internal/offers/memory"
	payoutsmem "example.com/dispatch/internal/payouts/memory"
	"example.com/dispatch/internal/shifts"
	shiftsmem "example.com/dispatch/internal/shifts/memory"
	"example.com/dispatch/internal/telemetry"
	trackingmem "example.com/dispatch/internal/tracking/memory"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/sdk/trace/tracetest"
)

const staffToken = "test-staff-token-0123456789"

const bramsOrder = `{"id":1048211,"restaurant_id":1644,"restaurant":"Quiet Table",
	"pickup":{"lat":52.0912,"lng":5.1214},"dropoff":{"lat":52.0975,"lng":5.129},
	"food":"38.50 EUR","tip":"5.00 EUR"}`

// client calls the whole service over HTTP, with no database behind it.
type client struct {
	t      *testing.T
	server *httptest.Server
}

func newClient(t *testing.T, options ...func(*telemetry.Telemetry)) client {
	t.Helper()
	tel, err := telemetry.New("none", io.Discard, io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	for _, option := range options {
		option(tel)
	}
	service := newApp(t, tel)
	server := httptest.NewServer(service.Handler(context.Background(), context.Background()))
	t.Cleanup(server.Close)
	return client{t, server}
}

// newApp wires the whole service on repositories in memory.
func newApp(t *testing.T, tel *telemetry.Telemetry) *app.App {
	t.Helper()
	cfg, err := config.Load(func(name string) string {
		return map[string]string{
			"DISPATCH_ADDR":        "127.0.0.1:0",
			"DISPATCH_DRAIN":       "500ms",
			"DATABASE_URL":         "postgres://unused/unused",
			"DISPATCH_POLL":        "10ms",
			"DISPATCH_TELEMETRY":   "none",
			"DISPATCH_STAFF_TOKEN": staffToken,
		}[name]
	})
	if err != nil {
		t.Fatal(err)
	}
	service, err := app.Wire(app.Deps{
		Config: cfg,
		Repositories: app.Repositories{
			Shifts: shiftsmem.New(
				shifts.Courier{ID: 212, Name: "Wim Dekker", Zone: "centre"},
				shifts.Courier{ID: 213, Name: "Noor Tan", Zone: "east"}),
			Offers:   offersmem.New(),
			Tracking: trackingmem.New(),
			Payouts:  payoutsmem.New(),
			Access: accessmem.New(map[int64]string{
				212: access.HashPIN("4815"), 213: access.HashPIN("1623"),
			}),
		},
		Telemetry: tel,
		Ping:      func(context.Context) error { return nil },
	})
	if err != nil {
		t.Fatal(err)
	}
	return service
}

// call sends one request and fails the test unless it gets the status want.
func (c client) call(token, method, path, body string, want int) string {
	c.t.Helper()
	var payload io.Reader
	if body != "" {
		payload = strings.NewReader(body)
	}
	req, err := http.NewRequestWithContext(c.t.Context(), method, c.server.URL+path, payload)
	if err != nil {
		c.t.Fatal(err)
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := c.server.Client().Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(resp.Body)
	if err != nil {
		c.t.Fatal(err)
	}
	if resp.StatusCode != want {
		c.t.Errorf("%s %s = %s %s, want %d", method, path, resp.Status, data, want)
	}
	return string(data)
}

func (c client) signIn(courier, pin string) string {
	c.t.Helper()
	data := c.call("", "POST", "/sessions",
		`{"courier_id":`+courier+`,"pin":"`+pin+`"}`, http.StatusCreated)
	var session struct {
		Token string `json:"token"`
	}
	if err := json.Unmarshal([]byte(data), &session); err != nil {
		c.t.Fatal(err)
	}
	return session.Token
}

func TestOrderFromOfferToDelivery(t *testing.T) {
	c := newClient(t)
	wim := c.signIn("212", "4815")
	noor := c.signIn("213", "1623")
	const position = "/couriers/212/positions"

	c.call(wim, "POST", position, `{"lat":52.09,"lng":5.12}`, http.StatusConflict)
	c.call(wim, "POST", "/shifts", "", http.StatusCreated) // shift 1, Wim's own
	c.call(wim, "POST", position, `{"lat":52.0914,"lng":5.1217}`, http.StatusNoContent)
	c.call(staffToken, "POST", "/shifts", `{"courier_id":213}`, http.StatusCreated)
	c.call(noor, "POST", "/couriers/213/positions", `{"lat":52.0915,"lng":5.1218}`,
		http.StatusNoContent)

	order := c.call(staffToken, "POST", "/orders", bramsOrder, http.StatusCreated)
	token := regexp.MustCompile(`/track/([A-Z2-7]{26})"`).FindStringSubmatch(order)
	if token == nil {
		t.Fatalf("no tracking link in %s", order)
	}
	c.call(staffToken, "POST", "/orders/1048211/offers", "", http.StatusOK)
	// Offer 1 went to Wim, offer 2 to Noor.
	c.call(noor, "POST", "/offers/1/accept", "", http.StatusNotFound)
	c.call(noor, "GET", "/couriers/212/offers", "", http.StatusNotFound)
	c.call(wim, "GET", "/couriers/212/offers", "", http.StatusOK)
	c.call(noor, "GET", "/orders/1048211", "", http.StatusNotFound)
	accepted := c.call(wim, "POST", "/offers/1/accept", "", http.StatusOK)
	c.call(noor, "POST", "/offers/2/accept", "", http.StatusConflict)
	// Wim's phone lost the answer and asks again.
	if again := c.call(wim, "POST", "/offers/1/accept", "", http.StatusOK); again != accepted {
		t.Errorf("second accept = %s, first %s", again, accepted)
	}

	// Only the customer and staff hold the tracking link.
	carried := c.call(wim, "GET", "/orders/1048211", "", http.StatusOK)
	if strings.Contains(accepted+carried, token[1]) {
		t.Error("a courier was shown the tracking token")
	}
	c.call(noor, "GET", "/orders/1048211", "", http.StatusNotFound)
	c.call(noor, "POST", position, `{"lat":0,"lng":0}`, http.StatusNotFound)
	c.call(noor, "POST", "/shifts/1/end", "", http.StatusNotFound)
	c.call(noor, "POST", "/shifts", `{"courier_id":212}`, http.StatusNotFound)
	c.call(noor, "POST", "/orders/1048211/delivered", "", http.StatusNotFound)

	c.call(wim, "POST", position, `{"lat":52.092,"lng":5.122}`, http.StatusNoContent)
	delivered := c.call(wim, "POST", "/orders/1048211/delivered", "", http.StatusOK)
	if again := c.call(wim, "POST", "/orders/1048211/delivered", "", http.StatusOK); again != delivered {
		t.Errorf("second report = %s, first %s", again, delivered)
	}

	// A delivered order's stream replays what happened and then closes. The
	// link is all the authorization it needs.
	events := c.call("", "GET", "/track/"+token[1]+"/events", "", http.StatusOK)
	for _, want := range []string{"event: position", `"lat":52.092`, "event: delivered"} {
		if !strings.Contains(events, want) {
			t.Errorf("stream lacks %q:\n%s", want, events)
		}
	}
	// The position from before Wim had the order stays private.
	if strings.Contains(events, "52.0914") {
		t.Errorf("stream shows a position from before the order:\n%s", events)
	}
	c.call("", "GET", "/track/guess/events", "", http.StatusNotFound)
	c.call("", "GET", "/readyz", "", http.StatusNoContent)

	c.call(wim, "POST", "/shifts/1/end", "", http.StatusOK)
	c.call(wim, "DELETE", "/sessions", "", http.StatusNoContent)
	c.call(wim, "GET", "/couriers/212/offers", "", http.StatusUnauthorized)
}

func TestWhoMayCallWhat(t *testing.T) {
	c := newClient(t)
	wim := c.signIn("212", "4815")

	staffRoutes := [][2]string{
		{"GET", "/shifts"}, {"POST", "/orders"}, {"POST", "/orders/1/offers"},
		{"POST", "/payouts/2027-01-04"}, {"GET", "/payouts/2027-01-04"},
	}
	courierRoutes := [][2]string{
		{"DELETE", "/sessions"}, {"POST", "/offers/1/accept"},
		{"POST", "/orders/1/delivered"}, {"POST", "/couriers/212/positions"},
	}
	either := [][2]string{
		{"POST", "/shifts"}, {"POST", "/shifts/1/end"}, {"GET", "/orders/1"},
		{"GET", "/couriers/212/offers"},
	}
	for _, routes := range [][][2]string{staffRoutes, courierRoutes, either} {
		for _, r := range routes {
			c.call("", r[0], r[1], "", http.StatusUnauthorized)
			c.call("not-a-token", r[0], r[1], "", http.StatusUnauthorized)
		}
	}
	for _, r := range staffRoutes {
		c.call(wim, r[0], r[1], "", http.StatusForbidden)
	}
	for _, r := range courierRoutes {
		c.call(staffToken, r[0], r[1], "", http.StatusForbidden)
	}
}

func TestSignInRefusals(t *testing.T) {
	c := newClient(t)
	wrong := c.call("", "POST", "/sessions", `{"courier_id":212,"pin":"0000"}`,
		http.StatusUnauthorized)
	unknown := c.call("", "POST", "/sessions", `{"courier_id":999,"pin":"0000"}`,
		http.StatusUnauthorized)
	if wrong != unknown {
		t.Errorf("a wrong PIN says %s, an unknown courier %s", wrong, unknown)
	}
	for range 4 {
		c.call("", "POST", "/sessions", `{"courier_id":212,"pin":"0000"}`, http.StatusUnauthorized)
	}
	c.call("", "POST", "/sessions", `{"courier_id":212,"pin":"4815"}`, http.StatusTooManyRequests)
	c.signIn("213", "1623") // the limit is per courier
}

func TestTokenStaysOutOfTraces(t *testing.T) {
	kept := tracetest.NewInMemoryExporter()
	c := newClient(t, func(tel *telemetry.Telemetry) {
		tel.Tracer = sdktrace.NewTracerProvider(sdktrace.WithSyncer(kept))
	})
	order := c.call(staffToken, "POST", "/orders", bramsOrder, http.StatusCreated)
	found := regexp.MustCompile(`/track/([A-Z2-7]{26})"`).FindStringSubmatch(order)
	if found == nil {
		t.Fatalf("no tracking link in %s", order)
	}
	token := found[1]
	kept.Reset()

	c.call("", "GET", "/track/"+token, "", http.StatusOK)
	c.call("", "GET", "/track/"+token+"/nothing", "", http.StatusNotFound)
	c.call("", "GET", "/track/"+token+"?again="+token, "", http.StatusOK)
	c.call("", "GET", "/healthz?t="+token, "", http.StatusNoContent)
	// The server ends the span after the client has its answer.
	c.server.Close()

	spans := kept.GetSpans()
	if len(spans) != 4 {
		t.Fatalf("%d spans for 4 requests", len(spans))
	}
	for _, span := range spans {
		if strings.Contains(span.Name, token) {
			t.Errorf("span name %q", span.Name)
		}
		for _, a := range span.Attributes {
			if strings.Contains(a.Value.String(), token) {
				t.Errorf("%s: %s = %s", span.Name, a.Key, a.Value.String())
			}
		}
	}
}

// An address and a browser are a person. A trace needs neither.
func TestCallerStaysOutOfTraces(t *testing.T) {
	kept := tracetest.NewInMemoryExporter()
	c := newClient(t, func(tel *telemetry.Telemetry) {
		tel.Tracer = sdktrace.NewTracerProvider(sdktrace.WithSyncer(kept))
	})
	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, c.server.URL+"/healthz", nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("X-Forwarded-For", "83.164.160.102")
	req.Header.Set("User-Agent", "Mozilla/5.0 (iPhone; Bram)")
	resp, err := c.server.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	_ = resp.Body.Close()
	// The server ends the span after the client has its answer.
	c.server.Close()

	for _, a := range kept.GetSpans()[0].Attributes {
		v := a.Value.String()
		if strings.Contains(v, "83.164.160.102") || strings.Contains(v, "iPhone") ||
			(a.Key == "client.address" || a.Key == "network.peer.address") && v != "" {
			t.Errorf("%s = %s", a.Key, v)
		}
	}
}

// logLines hands each log line to a test.
type logLines chan string

func (l logLines) Write(p []byte) (int, error) {
	select {
	case l <- string(p):
	default:
	}
	return len(p), nil
}

// A proxy has to hear that we are leaving while we still answer the phone.
func TestServeDrainsBeforeItCloses(t *testing.T) {
	logs := make(logLines, 100)
	tel, err := telemetry.New("none", logs, io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	service := newApp(t, tel)
	ctx, stop := context.WithCancel(t.Context())
	served := make(chan error, 1)
	go func() { served <- service.Serve(ctx) }()

	addr := regexp.MustCompile(`"listening","addr":"([^"]+)"`)
	var base string
	for base == "" {
		select {
		case line := <-logs:
			if found := addr.FindStringSubmatch(line); found != nil {
				base = "http://" + found[1]
			}
		case err := <-served:
			t.Fatalf("Serve = %v", err)
		}
	}
	// Each request dials anew, as a health check does.
	client := &http.Client{Transport: &http.Transport{DisableKeepAlives: true}}
	get := func(path string) int {
		t.Helper()
		resp, err := client.Get(base + path)
		if err != nil {
			t.Fatal(err)
		}
		_ = resp.Body.Close()
		return resp.StatusCode
	}
	if code := get("/readyz"); code != http.StatusNoContent {
		t.Fatalf("/readyz = %d before the signal", code)
	}

	stop()
	if code := get("/readyz"); code != http.StatusServiceUnavailable {
		t.Errorf("/readyz = %d while draining", code)
	}
	if code := get("/healthz"); code != http.StatusNoContent {
		t.Errorf("/healthz = %d while draining", code)
	}
	if err := <-served; err != nil {
		t.Errorf("Serve = %v", err)
	}
}
