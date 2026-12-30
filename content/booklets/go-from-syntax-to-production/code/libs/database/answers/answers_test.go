//go:build integration

package answers

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"reflect"
	"testing"
	"testing/fstest"
	"time"

	"example.com/libs/database/dburl"
	"example.com/libs/database/onduty"
	"example.com/libs/database/testdb"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

var ErrNoPosition = errors.New("no position yet")

func lastSeen(ctx context.Context, db *pgxpool.Pool, courier int64) (time.Time, error) {
	var at *time.Time
	err := db.QueryRow(ctx, `
		SELECT max(p.at) FROM couriers c LEFT JOIN positions p ON p.courier_id = c.id
		WHERE c.id = $1 GROUP BY c.id`, courier).Scan(&at)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return time.Time{}, fmt.Errorf("courier %d: %w", courier, errUnknown)
	case err != nil:
		return time.Time{}, fmt.Errorf("last position of courier %d: %w", courier, err)
	case at == nil:
		return time.Time{}, fmt.Errorf("courier %d: %w", courier, ErrNoPosition)
	}
	return *at, nil
}

var errUnknown = errors.New("unknown courier")

func pool(t *testing.T, url string) *pgxpool.Pool {
	t.Helper()
	db, err := pgxpool.New(t.Context(), url)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(db.Close)
	return db
}

func TestLastSeen(t *testing.T) {
	db := pool(t, dburl.Get())
	if at, err := lastSeen(t.Context(), db, 212); err != nil || at.IsZero() {
		t.Errorf("Wim: %v, %v", at, err)
	}
	if _, err := lastSeen(t.Context(), db, 300); !errors.Is(err, ErrNoPosition) {
		t.Errorf("off duty: %v", err)
	}
	if _, err := lastSeen(t.Context(), db, 7); !errors.Is(err, errUnknown) {
		t.Errorf("nobody: %v", err)
	}
}

func inTwo(ctx context.Context, db *pgxpool.Pool, zone string) ([]onduty.Courier, error) {
	rows, err := db.Query(ctx, `
		SELECT c.id, c.name, c.zone
		FROM shifts s JOIN couriers c ON c.id = s.courier_id
		WHERE s.ended_at IS NULL AND c.zone = $1
		ORDER BY c.id`, zone)
	if err != nil {
		return nil, fmt.Errorf("list couriers: %w", err)
	}
	couriers, err := pgx.CollectRows(rows, pgx.RowToStructByNameLax[onduty.Courier])
	if err != nil {
		return nil, fmt.Errorf("list couriers: %w", err)
	}
	ids := make([]int64, len(couriers))
	index := make(map[int64]int, len(couriers))
	for i, c := range couriers {
		ids[i], index[c.ID] = c.ID, i
	}
	rows, err = db.Query(ctx, `
		SELECT DISTINCT ON (courier_id) courier_id, lat, lng, at
		FROM positions WHERE courier_id = ANY($1)
		ORDER BY courier_id, id DESC`, ids)
	if err != nil {
		return nil, fmt.Errorf("list positions: %w", err)
	}
	var id int64
	var seen onduty.Courier
	_, err = pgx.ForEachRow(rows, []any{&id, &seen.Lat, &seen.Lng, &seen.SeenAt}, func() error {
		c := &couriers[index[id]]
		c.Lat, c.Lng, c.SeenAt = seen.Lat, seen.Lng, seen.SeenAt
		return nil
	})
	if err != nil {
		return nil, fmt.Errorf("list positions: %w", err)
	}
	return couriers, nil
}

func TestInTwo(t *testing.T) {
	config, err := pgxpool.ParseConfig(dburl.Get())
	if err != nil {
		t.Fatal(err)
	}
	var queries onduty.Counter
	config.ConnConfig.Tracer = &queries
	db, err := pgxpool.NewWithConfig(t.Context(), config)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(db.Close)
	got, err := inTwo(t.Context(), db, "north")
	if err != nil || queries.Count() != 2 {
		t.Fatalf("%d queries, %v", queries.Count(), err)
	}
	want, err := onduty.List(t.Context(), db, "north")
	if err != nil || len(want) == 0 || !reflect.DeepEqual(got, want) {
		t.Errorf("got %v\nwant %v, %v", got, want, err)
	}
}

func violates(err error, constraint string) bool {
	pgErr, ok := errors.AsType[*pgconn.PgError](err)
	return ok && pgErr.Code == "23505" && pgErr.ConstraintName == constraint
}

func TestViolates(t *testing.T) {
	db := pool(t, testdb.New(t))
	_, err := db.Exec(t.Context(), "INSERT INTO couriers VALUES (212, 'Wim')")
	if !violates(err, "couriers_pkey") || violates(err, "shifts_one_open") {
		t.Errorf("%v", err)
	}
}

var errChanged = errors.New("migration changed after it was applied")

func migrate(ctx context.Context, db *pgxpool.Pool, files fs.FS) error {
	names, err := fs.Glob(files, "*.sql")
	if err != nil {
		return err
	}
	return pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx,
			"CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, sum text NOT NULL)"); err != nil {
			return err
		}
		for _, name := range names {
			if err := apply(ctx, tx, files, name); err != nil {
				return fmt.Errorf("migration %s: %w", name, err)
			}
		}
		return nil
	})
}

func apply(ctx context.Context, tx pgx.Tx, files fs.FS, name string) error {
	script, err := fs.ReadFile(files, name)
	if err != nil {
		return err
	}
	hash := sha256.Sum256(script)
	sum := hex.EncodeToString(hash[:])
	tag, err := tx.Exec(ctx, `INSERT INTO schema_migrations (name, sum)
		VALUES ($1, $2) ON CONFLICT DO NOTHING`, name, sum)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		var applied string
		err := tx.QueryRow(ctx,
			"SELECT sum FROM schema_migrations WHERE name = $1", name).Scan(&applied)
		if err != nil {
			return err
		}
		if applied != sum {
			return errChanged
		}
		return nil
	}
	_, err = tx.Exec(ctx, string(script))
	return err
}

func TestMigrateNoticesAChange(t *testing.T) {
	db := pool(t, testdb.New(t))
	files := fstest.MapFS{"001_a.sql": {Data: []byte("CREATE TABLE a (id bigint)")}}
	for range 2 {
		if err := migrate(t.Context(), db, files); err != nil {
			t.Fatal(err)
		}
	}
	files["001_a.sql"] = &fstest.MapFile{Data: []byte("CREATE TABLE a (id int)")}
	if err := migrate(t.Context(), db, files); !errors.Is(err, errChanged) {
		t.Errorf("migrate = %v", err)
	}
}
