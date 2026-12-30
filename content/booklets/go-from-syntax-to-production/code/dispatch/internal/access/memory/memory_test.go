package memory_test

import (
	"testing"

	"example.com/dispatch/internal/access"
	"example.com/dispatch/internal/access/accesstest"
	"example.com/dispatch/internal/access/memory"
)

func TestRepository(t *testing.T) {
	accesstest.Run(t, func(_ *testing.T, pinHashes map[int64]string) access.Repository {
		return memory.New(pinHashes)
	})
}
