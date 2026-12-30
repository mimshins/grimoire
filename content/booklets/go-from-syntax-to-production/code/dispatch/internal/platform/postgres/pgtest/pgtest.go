//go:build integration

// Package pgtest gives each test a migrated database schema of its own.
package pgtest

import (
	"context"
	"crypto/rand"
	"net/url"
	"os"
	"strings"
	"testing"

	"example.com/dispatch/internal/platform/postgres"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Open returns a pool on a fresh schema of the database in DATABASE_URL. The
// schema is dropped when the test ends.
func Open(t testing.TB) *pgxpool.Pool {
	t.Helper()
	base, err := url.Parse(os.Getenv("DATABASE_URL"))
	if err != nil || base.Host == "" {
		t.Fatal("set DATABASE_URL to a postgres:// URL to run integration tests")
	}
	admin, err := postgres.Open(t.Context(), base.String(), 4)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(admin.Close)
	schema := "test_" + strings.ToLower(rand.Text())
	if _, err := admin.Exec(t.Context(), "CREATE SCHEMA "+schema); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		// t.Context has already ended when cleanups run.
		if _, err := admin.Exec(context.Background(), "DROP SCHEMA "+schema+" CASCADE"); err != nil {
			t.Error(err)
		}
	})

	query := base.Query()
	query.Set("search_path", schema)
	base.RawQuery = query.Encode()
	db, err := postgres.Open(t.Context(), base.String(), 4)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(db.Close)
	if err := postgres.Migrate(t.Context(), db); err != nil {
		t.Fatal(err)
	}
	return db
}
