// Command perdb measures two ways to give a test a database of its own, with
// the schema of dispatch-flat.
package main

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"log"
	"net/url"
	"os"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

const migration = "../dispatch-flat/internal/dispatch/migrations/001_init.sql"

func main() {
	if err := run(context.Background()); err != nil {
		log.Fatal(err)
	}
}

func run(ctx context.Context) error {
	dsn := os.Getenv("DATABASE_URL")
	base, err := url.Parse(dsn)
	if err != nil || base.Hostname() == "" ||
		base.Scheme != "postgres" && base.Scheme != "postgresql" {
		return errors.New("set DATABASE_URL to a Postgres URL with a host")
	}
	script, err := os.ReadFile(migration)
	if err != nil {
		return err
	}
	config, err := pgx.ParseConfig(dsn)
	if err != nil {
		return err
	}
	admin, err := pgx.ConnectConfig(ctx, config)
	if err != nil {
		return err
	}
	defer admin.Close(ctx)

	inSchema := func(name string) error {
		c := config.Copy()
		c.RuntimeParams["search_path"] = name
		return use(ctx, c, string(script))
	}
	inDatabase := func(sql string) func(string) error {
		return func(name string) error {
			c := config.Copy()
			c.Database = name
			return use(ctx, c, sql)
		}
	}
	template := "template_" + strings.ToLower(rand.Text())
	if _, err := admin.Exec(ctx, "CREATE DATABASE "+template); err != nil {
		return err
	}
	if err := inDatabase(string(script))(template); err != nil {
		return err
	}

	for _, way := range []struct {
		name, create, drop string
		use                func(string) error
	}{
		{"schema, then migrate", "CREATE SCHEMA %s", "DROP SCHEMA %s CASCADE", inSchema},
		{"copy of a template", "CREATE DATABASE %s TEMPLATE " + template, "DROP DATABASE %s",
			inDatabase("SELECT count(*) FROM orders")},
	} {
		var took []time.Duration
		for range 21 {
			name := "perdb_" + strings.ToLower(rand.Text())
			start := time.Now()
			if _, err := admin.Exec(ctx, fmt.Sprintf(way.create, name)); err != nil {
				return err
			}
			if err := way.use(name); err != nil {
				return err
			}
			if _, err := admin.Exec(ctx, fmt.Sprintf(way.drop, name)); err != nil {
				return err
			}
			took = append(took, time.Since(start))
		}
		slices.Sort(took)
		fmt.Printf("%-21s %v\n", way.name, took[len(took)/2].Round(time.Millisecond))
	}
	_, err = admin.Exec(ctx, "DROP DATABASE "+template)
	return err
}

func use(ctx context.Context, config *pgx.ConnConfig, sql string) error {
	db, err := pgx.ConnectConfig(ctx, config)
	if err != nil {
		return err
	}
	defer db.Close(ctx)
	_, err = db.Exec(ctx, sql)
	return err
}
