// Package testdb gives each test a Postgres schema of its own.
package testdb

import (
	"context"
	"crypto/rand"
	"net/url"
	"os"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
)

const tables = `
	CREATE TABLE couriers (
		id   bigint PRIMARY KEY,
		name text NOT NULL
	);
	CREATE TABLE shifts (
		id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
		courier_id bigint NOT NULL REFERENCES couriers,
		started_at timestamptz NOT NULL,
		ended_at   timestamptz
	);
	CREATE UNIQUE INDEX shifts_one_open ON shifts (courier_id) WHERE ended_at IS NULL;
	INSERT INTO couriers VALUES (211, 'Daan'), (212, 'Wim'), (213, 'Femi')`

// New creates a schema with three couriers and returns a URL that uses it. The
// schema is dropped when the test ends.
func New(t testing.TB) string {
	t.Helper()
	database := os.Getenv("DATABASE_URL")
	if database == "" {
		t.Fatal("set DATABASE_URL to run integration tests")
	}
	schema := "test_" + strings.ToLower(rand.Text())
	run(t, database, "CREATE SCHEMA "+schema)
	t.Cleanup(func() { run(t, database, "DROP SCHEMA "+schema+" CASCADE") })

	u, err := url.Parse(database)
	if err != nil {
		t.Fatal(err)
	}
	query := u.Query()
	query.Set("search_path", schema)
	u.RawQuery = query.Encode()
	run(t, u.String(), tables)
	return u.String()
}

func run(t testing.TB, database, sql string) {
	t.Helper()
	ctx := context.Background()
	conn, err := pgx.Connect(ctx, database)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = conn.Close(ctx) }()
	if _, err := conn.Exec(ctx, sql); err != nil {
		t.Fatal(err)
	}
}
