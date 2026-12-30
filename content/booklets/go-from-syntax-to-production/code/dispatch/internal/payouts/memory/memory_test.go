package memory_test

import (
	"testing"

	"example.com/dispatch/internal/payouts"
	"example.com/dispatch/internal/payouts/memory"
	"example.com/dispatch/internal/payouts/payoutstest"
)

func TestRepository(t *testing.T) {
	payoutstest.Run(t, func(*testing.T) payouts.Repository { return memory.New() })
}
