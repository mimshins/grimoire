//go:build integration

package postgres_test

import (
	"testing"

	"example.com/dispatch/internal/access"
	"example.com/dispatch/internal/access/accesstest"
	"example.com/dispatch/internal/access/postgres"
	"example.com/dispatch/internal/platform/postgres/pgtest"
)

func TestRepository(t *testing.T) {
	accesstest.Run(t, func(t *testing.T, pinHashes map[int64]string) access.Repository {
		db := pgtest.Open(t)
		for courier, hash := range pinHashes {
			_, err := db.Exec(t.Context(), "INSERT INTO courier_pins VALUES ($1, $2)", courier, hash)
			if err != nil {
				t.Fatal(err)
			}
		}
		return postgres.New(db)
	})
}
