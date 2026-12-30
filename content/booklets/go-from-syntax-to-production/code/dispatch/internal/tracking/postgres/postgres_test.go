//go:build integration

package postgres_test

import (
	"strings"
	"testing"
	"time"

	"example.com/dispatch/internal/platform/postgres/pgtest"
	"example.com/dispatch/internal/tracking"
	"example.com/dispatch/internal/tracking/postgres"
	"example.com/dispatch/internal/tracking/trackingtest"
	"github.com/jackc/pgx/v5"
)

func TestRepository(t *testing.T) {
	trackingtest.Run(t, func(t *testing.T) tracking.Repository { return postgres.New(pgtest.Open(t)) })
}

// Offers ask where couriers are for every waiting order. Reading the whole
// table for that gets slower with every day of work.
func TestLatestGoesThroughTheIndex(t *testing.T) {
	db := pgtest.Open(t)
	_, err := db.Exec(t.Context(), `
		INSERT INTO positions (courier_id, lat, lng, at)
		SELECT 200 + i % 60, 52.09, 5.12, timestamptz '2027-01-12 18:40Z' - i * interval '1 second'
		FROM generate_series(1, 50000) i;
		ANALYZE positions`)
	if err != nil {
		t.Fatal(err)
	}
	since := time.Date(2027, 1, 12, 18, 30, 0, 0, time.UTC)
	rows, err := db.Query(t.Context(), "EXPLAIN "+postgres.LatestQuery, []int64{212, 213}, since)
	if err != nil {
		t.Fatal(err)
	}
	lines, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		t.Fatal(err)
	}
	plan := strings.Join(lines, "\n")
	if !strings.Contains(plan, "positions_recent") || strings.Contains(plan, "Seq Scan on positions") {
		t.Errorf("plan:\n%s", plan)
	}
}
