//go:build integration

package dispatch

import (
	"context"
	"crypto/rand"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

var tuesday = time.Date(2027, 1, 12, 18, 40, 0, 0, time.UTC)

type fixture struct {
	*Store
	db  *pgxpool.Pool
	now time.Time
}

// newFixture returns a Store on a schema of its own, dropped after the test.
func newFixture(t *testing.T) *fixture {
	t.Helper()
	url := os.Getenv("DATABASE_URL")
	if url == "" {
		t.Fatal("set DATABASE_URL to run integration tests")
	}
	admin, err := Open(t.Context(), url, 4)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(admin.Close)
	schema := "test_" + strings.ToLower(rand.Text())
	if _, err := admin.Exec(t.Context(), "CREATE SCHEMA "+schema); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := admin.Exec(context.Background(), "DROP SCHEMA "+schema+" CASCADE"); err != nil {
			t.Error(err)
		}
	})
	separator := "?"
	if strings.Contains(url, "?") {
		separator = "&"
	}
	db, err := Open(t.Context(), url+separator+"search_path="+schema, 10)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(db.Close)
	if err := Migrate(t.Context(), db); err != nil {
		t.Fatal(err)
	}
	f := &fixture{db: db, now: tuesday}
	f.Store = NewStore(db, func() time.Time { return f.now },
		Rules{OfferCouriers: 8, OfferTTL: 45 * time.Second})
	return f
}

// onDuty adds couriers, puts them on duty and places them near the restaurant.
func (f *fixture) onDuty(t *testing.T, ids ...int64) {
	t.Helper()
	for _, id := range ids {
		_, err := f.db.Exec(t.Context(),
			"INSERT INTO couriers VALUES ($1, 'Courier', 'centre')", id)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := f.StartShift(t.Context(), id); err != nil {
			t.Fatal(err)
		}
		if err := f.AddPosition(t.Context(), id, Point{Lat: 52.09, Lng: 5.12}); err != nil {
			t.Fatal(err)
		}
	}
}

func (f *fixture) order(t *testing.T, id int64) Order {
	t.Helper()
	o, err := f.AddOrder(t.Context(), Order{
		ID: id, RestaurantID: 1644, Restaurant: "Quiet Table",
		Pickup: Point{Lat: 52.0912, Lng: 5.1214}, Dropoff: Point{Lat: 52.0975, Lng: 5.129},
		Food: eur(3850), Tip: eur(500),
	})
	if err != nil {
		t.Fatal(err)
	}
	return o
}

func TestExactlyOneCourierWins(t *testing.T) {
	f := newFixture(t)
	f.onDuty(t, 1, 2, 3, 4, 5, 6, 7, 8)
	f.order(t, 100)
	offers, err := f.SendOffers(t.Context(), 100, false)
	if err != nil || len(offers) != 8 {
		t.Fatalf("SendOffers = %d offers, %v", len(offers), err)
	}

	results := make([]error, len(offers))
	var wg sync.WaitGroup
	for i, offer := range offers {
		wg.Go(func() {
			_, results[i] = f.Accept(context.Background(), offer.ID, offer.CourierID)
		})
	}
	wg.Wait()

	var won int
	for _, err := range results {
		switch {
		case err == nil:
			won++
		case !errors.Is(err, ErrTaken):
			t.Errorf("loser got %v, want ErrTaken", err)
		}
	}
	if won != 1 {
		t.Errorf("%d couriers won", won)
	}
}

func TestOffersExpire(t *testing.T) {
	f := newFixture(t)
	f.onDuty(t, 1)
	f.order(t, 100)
	offers, err := f.SendOffers(t.Context(), 100, false)
	if err != nil {
		t.Fatal(err)
	}
	f.now = f.now.Add(45 * time.Second)
	if _, err := f.Accept(t.Context(), offers[0].ID, 1); !errors.Is(err, ErrExpired) {
		t.Errorf("accept at expiry = %v, want ErrExpired", err)
	}
	if n, err := f.ExpireOffers(t.Context()); err != nil || n != 1 {
		t.Errorf("ExpireOffers = %d, %v", n, err)
	}
}

func TestOrderFromOfferToPayout(t *testing.T) {
	f := newFixture(t)
	f.onDuty(t, 212)
	order := f.order(t, 1048211)
	api := &API{
		Store: f.Store, Logger: slog.New(slog.DiscardHandler), PublicURL: "http://dispatch.test",
		RequestTimeout: 5 * time.Second, Poll: 10 * time.Millisecond, Heartbeat: time.Minute,
		Stopping: context.Background(),
	}
	server := httptest.NewServer(api.Handler())
	t.Cleanup(server.Close)
	post := func(path, body string, want int) {
		t.Helper()
		resp, err := server.Client().Post(server.URL+path, "application/json", strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		_ = resp.Body.Close()
		if resp.StatusCode != want {
			t.Fatalf("POST %s = %s, want %d", path, resp.Status, want)
		}
	}

	offers, err := f.SendOffers(t.Context(), order.ID, false)
	if err != nil {
		t.Fatal(err)
	}
	post("/offers/1/accept", `{"courier_id":212,"extra":1}`, http.StatusBadRequest)
	post("/offers/1/accept", `{"courier_id":999}`, http.StatusNotFound)
	if offers[0].ID != 1 {
		t.Fatalf("offer ID = %d", offers[0].ID)
	}
	post("/offers/1/accept", `{"courier_id":212}`, http.StatusOK)
	post("/couriers/212/positions", `{"lat":52.092,"lng":5.122}`, http.StatusNoContent)
	post("/orders/1048211/delivered", `{"courier_id":212}`, http.StatusOK)

	// The delivered order's stream replays and then closes by itself.
	resp, err := server.Client().Get(server.URL + "/track/" + order.TrackingToken + "/events")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"event: position", `"lat":52.092`, "event: delivered"} {
		if !strings.Contains(string(data), want) {
			t.Errorf("stream lacks %q:\n%s", want, data)
		}
	}

	week, err := ParseWeek("2027-01-11")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.RunPayouts(t.Context(), week, false); !errors.Is(err, ErrWeekOpen) {
		t.Errorf("paying an open week = %v", err)
	}
	f.now = week.End()
	first, err := f.RunPayouts(t.Context(), week, false)
	if err != nil {
		t.Fatal(err)
	}
	second, err := f.RunPayouts(t.Context(), week, false)
	if err != nil {
		t.Fatal(err)
	}
	if first.Created != 1 || second.Created != 0 || len(second.Payouts) != 1 ||
		second.Payouts[0].Tips != eur(500) {
		t.Errorf("first %+v, second %+v", first, second)
	}
}

// pauseAccept holds every Accept right after it has written its own offer, at
// the lock of an advisory key, so that the sweep starts in the middle of it.
const pauseAccept = `
	CREATE FUNCTION pause() RETURNS trigger LANGUAGE plpgsql AS $$
	BEGIN PERFORM pg_advisory_xact_lock(hashtext(current_schema())); RETURN NEW; END $$;
	CREATE TRIGGER pause AFTER UPDATE ON offers FOR EACH ROW
	WHEN (NEW.status = 'accepted') EXECUTE FUNCTION pause()`

func TestSweepDuringAccept(t *testing.T) {
	f := newFixture(t)
	f.onDuty(t, 1, 2)
	f.order(t, 100)
	offers, err := f.SendOffers(t.Context(), 100, false)
	if err != nil || len(offers) != 2 {
		t.Fatalf("SendOffers = %d offers, %v", len(offers), err)
	}
	// The worker's clock is past the deadline, the courier's not yet.
	late := NewStore(f.db, func() time.Time { return tuesday.Add(time.Minute) }, Rules{})
	ctx := t.Context()
	if _, err := f.db.Exec(ctx, pauseAccept); err != nil {
		t.Fatal(err)
	}
	gate, err := f.db.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = gate.Rollback(context.Background()) }()
	if _, err := gate.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtext(current_schema()))"); err != nil {
		t.Fatal(err)
	}

	// The second offer, so that the sweep meets the other one first.
	accepted := make(chan error, 1)
	go func() {
		_, err := f.Accept(ctx, offers[1].ID, offers[1].CourierID)
		accepted <- err
	}()
	for waiting := 0; waiting == 0; time.Sleep(10 * time.Millisecond) {
		err := f.db.QueryRow(ctx, `SELECT count(*) FROM pg_locks
			WHERE locktype = 'advisory' AND NOT granted
			AND objid = hashtext(current_schema())::oid`).Scan(&waiting)
		if err != nil {
			t.Fatal(err)
		}
	}
	swept := make(chan error, 1)
	go func() {
		_, err := late.ExpireOffers(ctx)
		swept <- err
	}()
	// A sweep that does not wait for the order is done by now.
	time.Sleep(500 * time.Millisecond)
	if err := gate.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	if err := <-accepted; err != nil {
		t.Errorf("Accept = %v", err)
	}
	if err := <-swept; err != nil {
		t.Errorf("sweep = %v", err)
	}
}

// A courier who loses reception while reporting a delivery has still made it.
func TestDeliveryIsRecordedAfterTheCourierHangsUp(t *testing.T) {
	f := newFixture(t)
	f.onDuty(t, 212)
	f.order(t, 100)
	offers, err := f.SendOffers(t.Context(), 100, false)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.Accept(t.Context(), offers[0].ID, 212); err != nil {
		t.Fatal(err)
	}
	api := &API{
		Store: f.Store, Logger: slog.New(slog.DiscardHandler),
		RequestTimeout: 5 * time.Second, Stopping: t.Context(),
	}
	gone, cancel := context.WithCancel(t.Context())
	cancel()
	r := httptest.NewRequestWithContext(gone, http.MethodPost, "/orders/100/delivered",
		strings.NewReader(`{"courier_id":212}`))
	api.Handler().ServeHTTP(httptest.NewRecorder(), r)

	order, err := f.Order(t.Context(), 100)
	if err != nil || order.Status != Delivered {
		t.Errorf("order after the hang-up = %v, %v", order.Status, err)
	}
}
