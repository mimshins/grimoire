//go:build integration

package postgres_test

import (
	"testing"

	"example.com/dispatch/internal/platform/postgres/pgtest"
	"example.com/dispatch/internal/shifts"
	"example.com/dispatch/internal/shifts/postgres"
	"example.com/dispatch/internal/shifts/shiftstest"
)

func TestRepository(t *testing.T) {
	shiftstest.Run(t, func(t *testing.T, couriers ...shifts.Courier) shifts.Repository {
		db := pgtest.Open(t)
		for _, c := range couriers {
			_, err := db.Exec(t.Context(), "INSERT INTO couriers VALUES ($1, $2, $3)", c.ID, c.Name, c.Zone)
			if err != nil {
				t.Fatal(err)
			}
		}
		return postgres.New(db)
	})
}
