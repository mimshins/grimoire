package late

import (
	"bytes"
	"flag"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/go-cmp/cmp"
)

var update = flag.Bool("update", false, "rewrite the golden files")

// golden compares got with testdata/name.golden, or rewrites that file.
func golden(t *testing.T, name string, got []byte) {
	t.Helper()
	path := filepath.Join("testdata", name+".golden")
	if *update {
		if err := os.WriteFile(path, got, 0o644); err != nil {
			t.Fatal(err)
		}
		return
	}
	want, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	lines := func(b []byte) []string { return strings.Split(string(b), "\n") }
	if diff := cmp.Diff(lines(want), lines(got)); diff != "" {
		t.Errorf("%s (-want +got):\n%s", path, diff)
	}
}

func TestDigest(t *testing.T) {
	at := func(hour, minute int) time.Time {
		return time.Date(2026, 11, 27, hour, minute, 0, 0, time.UTC)
	}
	var out bytes.Buffer
	err := Digest(&out, at(0, 0), []Pickup{
		{Order{1032018, "Quiet Table", at(18, 31)}, at(19, 24)},
		{Order{1032027, "Harbour Fry", at(18, 40)}, at(18, 52)},
		{Order{1032031, "Noodle Barge", at(18, 44)}, at(19, 51)},
	})
	if err != nil {
		t.Fatal(err)
	}
	golden(t, "digest", out.Bytes())
}
