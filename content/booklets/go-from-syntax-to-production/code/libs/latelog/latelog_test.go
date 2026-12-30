//go:build integration

package latelog

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"net/url"
	"os"
	"strings"
	"testing"

	"example.com/lessons/testing/late"
	"example.com/lessons/testing/late/latetest"
	"github.com/jackc/pgx/v5/pgxpool"
)

// admin and template are set by TestMain and only read by the tests.
var (
	admin    *pgxpool.Pool
	template = "template_" + strings.ToLower(rand.Text())
)

func TestMain(m *testing.M) {
	if err := prepare(context.Background()); err != nil {
		fmt.Fprintln(os.Stderr, "prepare the template:", err)
		os.Exit(1)
	}
	m.Run()
	_, err := admin.Exec(context.Background(), "DROP DATABASE "+template)
	if err != nil {
		fmt.Fprintln(os.Stderr, "drop the template:", err)
	}
	admin.Close()
}

// prepare creates a database with our tables, for the tests to copy.
func prepare(ctx context.Context) error {
	dsn := os.Getenv("DATABASE_URL")
	base, err := url.Parse(dsn)
	if err != nil || base.Hostname() == "" ||
		base.Scheme != "postgres" && base.Scheme != "postgresql" {
		return errors.New("set DATABASE_URL to a Postgres URL with a host")
	}
	if admin, err = pgxpool.New(ctx, dsn); err != nil {
		return err
	}
	if _, err := admin.Exec(ctx, "CREATE DATABASE "+template); err != nil {
		return err
	}
	db, err := connect(ctx, template)
	if err != nil {
		return err
	}
	defer db.Close() // Postgres copies no database that somebody is using
	_, err = db.Exec(ctx, Schema)
	return err
}

func connect(ctx context.Context, database string) (*pgxpool.Pool, error) {
	config := admin.Config()
	config.ConnConfig.Database = database
	return pgxpool.NewWithConfig(ctx, config)
}

// newDatabase returns a copy of the template, dropped after the test.
func newDatabase(t *testing.T) *pgxpool.Pool {
	t.Helper()
	name := "test_" + strings.ToLower(rand.Text())
	_, err := admin.Exec(t.Context(), "CREATE DATABASE "+name+" TEMPLATE "+template)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := admin.Exec(context.Background(), "DROP DATABASE "+name); err != nil {
			t.Error(err)
		}
	})
	db, err := connect(t.Context(), name)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(db.Close)
	return db
}

func TestLog(t *testing.T) {
	latetest.RunLog(t, func(t *testing.T) late.Log { return Log{newDatabase(t)} })
}
