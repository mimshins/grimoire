//go:build integration

package postgres_test

import (
	"context"
	"testing"
	"time"

	"example.com/dispatch/internal/geo"
	"example.com/dispatch/internal/offers"
	"example.com/dispatch/internal/offers/offerstest"
	"example.com/dispatch/internal/offers/postgres"
	"example.com/dispatch/internal/platform/postgres/pgtest"
	"example.com/money/v2"
)

func TestRepository(t *testing.T) {
	offerstest.Run(t, func(t *testing.T) offers.Repository { return postgres.New(pgtest.Open(t)) })
}

// pauseAccept holds every Accept right after it has written its own offer, at
// the lock of an advisory key, so that the sweep starts in the middle of it.
const pauseAccept = `
	CREATE FUNCTION pause() RETURNS trigger LANGUAGE plpgsql AS $$
	BEGIN PERFORM pg_advisory_xact_lock(hashtext(current_schema())); RETURN NEW; END $$;
	CREATE TRIGGER pause AFTER UPDATE ON offers FOR EACH ROW
	WHEN (NEW.status = 'accepted') EXECUTE FUNCTION pause()`

func TestSweepDuringAccept(t *testing.T) {
	db := pgtest.Open(t)
	repo := postgres.New(db)
	now := time.Date(2027, 1, 12, 18, 40, 0, 0, time.UTC)
	at := geo.Point{Lat: 52.09, Lng: 5.12}
	err := repo.Add(t.Context(), offers.Order{
		ID: 1, RestaurantID: 1644, Restaurant: "Quiet Table", Pickup: at, Dropoff: at,
		Food: money.New(3850, money.EUR), Tip: money.New(500, money.EUR),
		Status: offers.Ready, ReadyAt: now, TrackingToken: "token",
	})
	if err != nil {
		t.Fatal(err)
	}
	expires := now.Add(45 * time.Second)
	saved, err := repo.SaveOffers(t.Context(), 1, []offers.Offer{
		{OrderID: 1, CourierID: 7, ExpiresAt: expires},
		{OrderID: 1, CourierID: 8, ExpiresAt: expires},
	}, now)
	if err != nil {
		t.Fatal(err)
	}
	ctx := t.Context()
	if _, err := db.Exec(ctx, pauseAccept); err != nil {
		t.Fatal(err)
	}
	gate, err := db.Begin(ctx)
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
		_, err := repo.Accept(ctx, saved[1].ID, 8, now)
		accepted <- err
	}()
	for waiting := 0; waiting == 0; time.Sleep(10 * time.Millisecond) {
		err := db.QueryRow(ctx, `SELECT count(*) FROM pg_locks
			WHERE locktype = 'advisory' AND NOT granted
			AND objid = hashtext(current_schema())::oid`).Scan(&waiting)
		if err != nil {
			t.Fatal(err)
		}
	}
	swept := make(chan error, 1)
	go func() {
		_, err := repo.Expire(ctx, now.Add(time.Minute))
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
