package memory_test

import (
	"testing"

	"example.com/dispatch/internal/offers"
	"example.com/dispatch/internal/offers/memory"
	"example.com/dispatch/internal/offers/offerstest"
)

func TestRepository(t *testing.T) {
	offerstest.Run(t, func(*testing.T) offers.Repository { return memory.New() })
}
