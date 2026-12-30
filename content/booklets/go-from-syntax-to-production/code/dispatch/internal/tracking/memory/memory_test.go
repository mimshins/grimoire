package memory_test

import (
	"testing"

	"example.com/dispatch/internal/tracking"
	"example.com/dispatch/internal/tracking/memory"
	"example.com/dispatch/internal/tracking/trackingtest"
)

func TestRepository(t *testing.T) {
	trackingtest.Run(t, func(*testing.T) tracking.Repository { return memory.New() })
}
