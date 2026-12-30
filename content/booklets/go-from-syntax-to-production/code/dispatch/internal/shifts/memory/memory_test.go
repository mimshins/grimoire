package memory_test

import (
	"testing"

	"example.com/dispatch/internal/shifts"
	"example.com/dispatch/internal/shifts/memory"
	"example.com/dispatch/internal/shifts/shiftstest"
)

func TestRepository(t *testing.T) {
	shiftstest.Run(t, func(_ *testing.T, couriers ...shifts.Courier) shifts.Repository {
		return memory.New(couriers...)
	})
}
