//go:build integration

package onduty

import (
	"context"
	"reflect"
	"testing"

	"example.com/libs/database/dburl"
	"github.com/jackc/pgx/v5/pgxpool"
)

func open(t testing.TB) (*pgxpool.Pool, *Counter) {
	t.Helper()
	config, err := pgxpool.ParseConfig(dburl.Get())
	if err != nil {
		t.Fatal(err)
	}
	var queries Counter
	config.ConnConfig.Tracer = &queries
	db, err := pgxpool.NewWithConfig(t.Context(), config)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(db.Close)
	return db, &queries
}

// These tests read the seeded database: 12 couriers are on duty in the north.
func TestListAsksOnce(t *testing.T) {
	db, queries := open(t)
	couriers, err := List(t.Context(), db, "north")
	if err != nil {
		t.Fatal(err)
	}
	if got := queries.Count(); got != 1 {
		t.Errorf("%d couriers took %d queries, want 1", len(couriers), got)
	}
}

func TestSlowlyAsksForEach(t *testing.T) {
	db, queries := open(t)
	slow, err := Slowly(t.Context(), db, "north")
	if err != nil {
		t.Fatal(err)
	}
	if got := queries.Count(); got != int64(len(slow)+1) || len(slow) == 0 {
		t.Errorf("%d couriers took %d queries", len(slow), got)
	}
	fast, err := List(t.Context(), db, "north")
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(slow, fast) {
		t.Errorf("Slowly = %+v\nList = %+v", slow, fast)
	}
	t.Logf("%d couriers took %d queries", len(slow), len(slow)+1)
}

// Somebody who has just started a shift belongs on the list as well.
func TestNoPositionYet(t *testing.T) {
	db, _ := open(t)
	const id, zone = 999_001, "test-no-position"
	remove := func() {
		_, err := db.Exec(context.Background(), "DELETE FROM shifts WHERE courier_id = $1", id)
		if err != nil {
			t.Error(err)
		}
		if _, err := db.Exec(context.Background(), "DELETE FROM couriers WHERE id = $1", id); err != nil {
			t.Error(err)
		}
	}
	remove()
	defer remove()
	_, err := db.Exec(t.Context(),
		"INSERT INTO couriers (id, name, zone) VALUES ($1, 'New', $2)", id, zone)
	if err != nil {
		t.Fatal(err)
	}
	_, err = db.Exec(t.Context(),
		"INSERT INTO shifts (courier_id, started_at) VALUES ($1, now())", id)
	if err != nil {
		t.Fatal(err)
	}
	slow, err := Slowly(t.Context(), db, zone)
	if err != nil || len(slow) != 1 || slow[0].SeenAt != nil {
		t.Errorf("Slowly = %+v, %v", slow, err)
	}
	fast, err := List(t.Context(), db, zone)
	if err != nil || !reflect.DeepEqual(slow, fast) {
		t.Errorf("List = %+v, %v", fast, err)
	}
}

func benchmark(b *testing.B, list func(context.Context, *pgxpool.Pool, string) ([]Courier, error)) {
	db, _ := open(b)
	for b.Loop() {
		if _, err := list(b.Context(), db, "north"); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkSlowly(b *testing.B) { benchmark(b, Slowly) }
func BenchmarkList(b *testing.B)   { benchmark(b, List) }
