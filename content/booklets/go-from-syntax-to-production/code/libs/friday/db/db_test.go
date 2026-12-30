//go:build integration && broken

package db

import (
	"context"
	"testing"
	"time"

	"example.com/libs/database/testdb"
	"example.com/libs/friday"
	"github.com/jackc/pgx/v5/pgxpool"
)

// counter is the counter of Quiet Table, with one soup on it.
type counter struct{}

func (counter) Waiting(context.Context) ([]friday.Order, error) {
	return []friday.Order{{ID: 1032018, Restaurant: "Quiet Table", ReadyAt: ready}}, nil
}

var ready = time.Date(2026, 11, 27, 18, 31, 0, 0, time.UTC)

type tomasz struct{ t *testing.T }

func (p tomasz) Page(_ context.Context, text string) error {
	p.t.Log(text)
	return nil
}

func TestFridayEvening(t *testing.T) {
	db, err := pgxpool.New(t.Context(), testdb.New(t))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(db.Close)
	_, err = db.Exec(t.Context(),
		"CREATE TABLE pages (order_id bigint NOT NULL, at timestamptz NOT NULL)")
	if err != nil {
		t.Fatal(err)
	}
	w := friday.Watch{
		Queue: counter{}, Log: Log{db}, Pager: tomasz{t},
		Now: func() time.Time { return ready.Add(10 * time.Minute) },
	}
	if err := w.Check(t.Context()); err != nil {
		t.Error(err)
	}
}
