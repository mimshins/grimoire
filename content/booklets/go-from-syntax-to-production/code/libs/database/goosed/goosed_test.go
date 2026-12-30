//go:build integration

package goosed

import (
	"testing"

	"example.com/libs/database/testdb"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestMigrateTwice(t *testing.T) {
	pool, err := pgxpool.New(t.Context(), testdb.New(t))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	for _, want := range []int{2, 0} {
		results, err := Migrate(t.Context(), pool)
		if err != nil {
			t.Fatal(err)
		}
		for _, r := range results {
			t.Log(r)
		}
		if len(results) != want {
			t.Errorf("applied %d migrations, want %d", len(results), want)
		}
	}
}
