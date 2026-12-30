//go:build unix

package legacy

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func TestPack(t *testing.T) {
	name := filepath.Join(t.TempDir(), "Harbour & Docks; week 2.csv")
	if err := os.WriteFile(name, []byte("212;180.24\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	canceled, cancel := context.WithCancel(t.Context())
	cancel()
	if err := Pack(canceled, name); err == nil {
		t.Error("a canceled Pack reported success")
	}
	if _, err := os.Stat(name + ".gz"); err == nil {
		t.Error("a failed Pack left a file")
	}
	if err := Pack(t.Context(), name); err != nil {
		t.Fatal(err)
	}
	out, err := exec.Command("gzip", "-dc", name+".gz").Output()
	if err != nil || string(out) != "212;180.24\n" {
		t.Errorf("got %q, %v", out, err)
	}
}
