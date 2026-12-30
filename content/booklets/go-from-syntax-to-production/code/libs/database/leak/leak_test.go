//go:build integration

package main

import (
	"context"
	"database/sql"
	"testing"
	"time"

	"example.com/libs/database/dburl"
	"github.com/jackc/pgx/v5/pgxpool"
)

// database/sql closes the rows of a query whose context has ended.
func TestCancelGivesTheConnectionBack(t *testing.T) {
	db, err := sql.Open("pgx", dburl.Get())
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	if _, err := nearby(ctx, db, point{52.0912, 5.1214}); err != nil {
		t.Fatal(err)
	}
	if n := db.Stats().InUse; n != 1 {
		t.Fatalf("%d connections in use, want 1", n)
	}
	cancel()
	for range 100 {
		if db.Stats().InUse == 0 {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Error("the connection never came back")
}

// pgxpool waits for the caller to close them.
func TestCancelIsNotEnoughForPgx(t *testing.T) {
	db, err := pgxpool.New(t.Context(), dburl.Get())
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	rows, err := db.Query(ctx, "SELECT courier_id FROM shifts")
	if err != nil {
		t.Fatal(err)
	}
	rows.Next()
	cancel()
	time.Sleep(200 * time.Millisecond)
	if n := db.Stat().AcquiredConns(); n != 1 {
		t.Errorf("%d connections in use, want 1", n)
	}
	rows.Close()
	if n := db.Stat().AcquiredConns(); n != 0 {
		t.Errorf("after Close: %d connections in use, want 0", n)
	}
	db.Close()
}
