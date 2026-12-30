//go:build integration

package postgres_test

import (
	"testing"

	"example.com/dispatch/internal/payouts"
	"example.com/dispatch/internal/payouts/payoutstest"
	"example.com/dispatch/internal/payouts/postgres"
	"example.com/dispatch/internal/platform/postgres/pgtest"
)

func TestRepository(t *testing.T) {
	payoutstest.Run(t, func(t *testing.T) payouts.Repository { return postgres.New(pgtest.Open(t)) })
}
