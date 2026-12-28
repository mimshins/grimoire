package timeseries_test

import (
	"context"
	"testing"

	"delivery/pg"

	"github.com/jackc/pgx/v5"
)

// inTx runs fn on the real schema and rolls everything back.
func inTx(t *testing.T, fn func(exec func(string), one func(string) float64)) {
	ctx := context.Background()
	pool, err := pg.Open(ctx)
	if err != nil {
		t.Skip(err)
	}
	defer pool.Close()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func(tx pgx.Tx) { _ = tx.Rollback(ctx) }(tx)

	fn(func(sql string) {
		t.Helper()
		if _, err := tx.Exec(ctx, sql); err != nil {
			t.Fatal(err)
		}
	}, func(sql string) (x float64) {
		t.Helper()
		if err := tx.QueryRow(ctx, sql).Scan(&x); err != nil {
			t.Fatal(err)
		}
		return x
	})
}

const (
	makeWeek = `SELECT make_position_partitions('2035-03-05 00:00+00', '2035-03-05 00:00+00')`
	meters   = `SELECT coalesce(sum(meters), 0)::float8 FROM position_rollups WHERE hour >= '2035-01-01'`
	pings    = `SELECT coalesce(sum(pings), 0)::float8 FROM position_rollups WHERE hour >= '2035-01-01'`
)

func TestLatePingChangesTheHourAfterIt(t *testing.T) {
	inTx(t, func(exec func(string), one func(string) float64) {
		exec(makeWeek)
		exec(`INSERT INTO courier_positions VALUES
			(4, '2035-03-06 10:55+00', 52.500, 13.4), (4, '2035-03-06 11:01+00', 52.506, 13.4)`)
		exec(`SELECT roll_up_positions()`)
		if m := one(meters); m != 0 {
			t.Fatalf("a gap of six minutes counted as %v m", m)
		}
		exec(`INSERT INTO courier_positions VALUES (4, '2035-03-06 10:59+00', 52.504, 13.4)`)
		exec(`SELECT roll_up_positions()`)
		if m, n := one(meters), one(pings); m < 667 || m > 669 || n != 3 {
			t.Fatalf("got %v m from %v pings, want 668 m from 3", m, n)
		}
	})
}

func TestStraysMoveToTheirWeekAndAreRolledUp(t *testing.T) {
	inTx(t, func(exec func(string), one func(string) float64) {
		exec(`INSERT INTO courier_positions VALUES (4, '2035-03-06 10:00+00', 52.5, 13.4)`)
		exec(`SELECT roll_up_positions()`)
		if n := one(pings); n != 0 {
			t.Fatalf("%v pings rolled up without a partition", n)
		}
		exec(makeWeek)
		exec(`SELECT roll_up_positions()`)
		if n, m := one(pings), one(`SELECT count(*)::float8 FROM courier_positions_20350305`); n != 1 || m != 1 {
			t.Fatalf("%v pings rolled up, %v rows in the week", n, m)
		}
	})
}

func TestRollupOutlivesItsWeek(t *testing.T) {
	inTx(t, func(exec func(string), one func(string) float64) {
		exec(makeWeek)
		exec(`SELECT make_position_partitions('2035-03-12 00:00+00', '2035-03-12 00:00+00')`)
		exec(`INSERT INTO courier_positions
			SELECT 4, timestamptz '2035-03-06 10:00+00' + m * interval '1 minute', 52.5, 13.4
			FROM generate_series(0, 59) AS m`)
		exec(`SELECT roll_up_positions()`)
		exec(`SELECT drop_position_partitions('2035-03-12 00:00+00')`)
		exec(`INSERT INTO courier_positions VALUES (4, '2035-03-06 10:30:30+00', 52.5, 13.4)`)
		exec(`SELECT roll_up_positions()`)
		if n := one(pings); n != 60 {
			t.Fatalf("the hour has %v pings after a very late one, want 60", n)
		}
	})
}

// The upkeep was down while a whole week went by, and nobody made that week.
func TestGapIsRolledUpBeforeItIsForgotten(t *testing.T) {
	for _, recovered := range []string{"2035-03-21 03:00+00", "2035-08-01 03:00+00"} {
		inTx(t, func(exec func(string), one func(string) float64) {
			exec(makeWeek)
			exec(`INSERT INTO courier_positions
				SELECT 4, timestamptz '2035-03-13 10:00+00' + m * interval '1 minute', 52.5, 13.4
				FROM generate_series(0, 59) AS m`)
			exec(`SELECT forget_position_weeks('` + recovered + `')`)
			if n := one(`SELECT count(*)::float8 FROM courier_positions_default`); n != 60 {
				t.Fatalf("%s: retention left %v of 60 strays", recovered, n)
			}
			exec(`SELECT prepare_position_weeks('` + recovered + `')`)
			exec(`SELECT forget_position_weeks('` + recovered + `')`)
			exec(`SELECT forget_position_weeks('2035-09-01 03:00+00')`)
			if n := one(pings); n != 60 {
				t.Fatalf("%s: %v of 60 pings reached the rollup", recovered, n)
			}
		})
	}
}
