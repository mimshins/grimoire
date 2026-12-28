package scheduler_test

import (
	"context"
	"slices"
	"sync"
	"testing"
	"time"

	"delivery/pg"
	"delivery/scheduler"

	"github.com/jackc/pgx/v5/pgxpool"
)

func setup(t *testing.T, startsAt, every, timezone, missed string, overlap bool) (context.Context, *pgxpool.Pool) {
	ctx := context.Background()
	pool, err := pg.Open(ctx)
	if err != nil {
		t.Skip(err)
	}
	t.Cleanup(pool.Close)
	if _, err := pool.Exec(ctx, "TRUNCATE schedules, schedule_runs, jobs"); err != nil {
		t.Skip(err)
	}
	_, err = pool.Exec(ctx, `
		INSERT INTO schedules (name, kind, starts_at, every, timezone, missed, overlap)
		VALUES ('test', 'test', $1::text::timestamp, $2::text::interval, $3, $4, $5)`,
		startsAt, every, timezone, missed, overlap)
	if err != nil {
		t.Fatal(err)
	}
	return ctx, pool
}

func at(s string) time.Time {
	t, err := time.Parse(time.RFC3339, s)
	if err != nil {
		panic(err)
	}
	return t
}

func TestMissedRuns(t *testing.T) {
	// The scheduler comes back at 02:50 on the third night, or at 02:31.
	for _, c := range []struct {
		missed, now      string
		started, skipped int
	}{
		{"all", "2026-11-22T02:50:00Z", 3, 0},
		{"once", "2026-11-22T02:50:00Z", 1, 2},
		{"skip", "2026-11-22T02:50:00Z", 0, 3},
		{"skip", "2026-11-22T02:30:40Z", 1, 2},
	} {
		ctx, pool := setup(t, "2026-11-20 02:30", "1 day", "UTC", c.missed, true)
		runs, err := scheduler.Tick(ctx, pool, at(c.now))
		if err != nil {
			t.Fatal(err)
		}
		started := 0
		for _, run := range runs {
			if run.JobID != nil {
				started++
			}
		}
		if started != c.started || len(runs)-started != c.skipped {
			t.Errorf("%s at %s: %d started, %d missed", c.missed, c.now, started, len(runs)-started)
		}
	}
}

func TestClockChanges(t *testing.T) {
	for start, want := range map[string][]string{
		"2026-03-28 02:30": {"2026-03-28T01:30:00Z", "2026-03-29T01:30:00Z", "2026-03-30T00:30:00Z"},
		"2026-10-24 02:30": {"2026-10-24T00:30:00Z", "2026-10-25T01:30:00Z", "2026-10-26T01:30:00Z"},
	} {
		ctx, pool := setup(t, start, "1 day", "Europe/Berlin", "all", true)
		runs, err := scheduler.Tick(ctx, pool, at(want[2]))
		if err != nil {
			t.Fatal(err)
		}
		var got []string
		for _, run := range runs {
			got = append(got, run.DueAt.UTC().Format(time.RFC3339))
		}
		if !slices.Equal(got, want) {
			t.Errorf("from %s: %v", start, got)
		}
	}
}

func TestManySchedulers(t *testing.T) {
	ctx, pool := setup(t, "2026-01-01 02:30", "1 day", "UTC", "all", false)
	now := at("2026-02-09T02:30:00Z") // the fortieth run
	ctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()

	count := func(query string) (n int, err error) {
		err = pool.QueryRow(ctx, query).Scan(&n)
		return n, err
	}
	var wg sync.WaitGroup
	for range 8 {
		wg.Go(func() {
			for {
				if _, err := scheduler.Tick(ctx, pool, now); err != nil {
					t.Error(err)
					return
				}
				if open, err := count("SELECT count(*) FROM jobs"); err != nil || open > 1 {
					t.Error("open runs:", open, err)
					return
				}
				if _, err := pool.Exec(ctx, "DELETE FROM jobs"); err != nil {
					t.Error(err)
					return
				}
				if left, err := count("SELECT count(*) FROM schedules WHERE ticks < 40"); err != nil || left == 0 {
					return
				}
			}
		})
	}
	wg.Wait()

	jobs, err := count("SELECT count(DISTINCT job_id) FROM schedule_runs")
	if err != nil || jobs != 40 {
		t.Fatal("runs with a job of their own:", jobs, err)
	}
}
