//go:build broken

package tools

import (
	"context"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"testing"
)

func TestZones(t *testing.T) {
	path := filepath.Join(t.TempDir(), "zones.txt")
	if err := os.WriteFile(path, []byte("north\nsouth\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	file, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()

	for _, zone := range []string{"north", "south"} {
		t.Run(zone, func(t *testing.T) {
			t.Parallel()
			if _, err := file.ReadAt(make([]byte, 5), 0); err != nil {
				t.Error(err)
			}
		})
	}
}

func TestLogs(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(t.Output(), nil))
	logger.Info("offers sent", "order_id", 1032018, "count", 0)
	t.Errorf("nobody got an offer")
}

func TestCleanupContext(t *testing.T) {
	t.Cleanup(func() {
		t.Log("t.Context: ", t.Context().Err())
		t.Log("Background:", context.Background().Err())
	})
}

func TestSetenvInParallel(t *testing.T) {
	t.Parallel()
	t.Setenv("DISPATCH_CLOCK_START", "2026-11-27T18:41:00Z")
}

func TestArtifact(t *testing.T) {
	t.Attr("area", "digest")
	file, err := os.Create(filepath.Join(t.ArtifactDir(), "digest.txt"))
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	if _, err := io.WriteString(file, "Late orders\n"); err != nil {
		t.Fatal(err)
	}
}
