package payctl_test

import (
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// TestSameLine types the same lines into all four versions. Run it with -v to
// see what each of them answers.
func TestSameLine(t *testing.T) {
	versions := []string{"std", "withcobra", "withurfave", "withkong"}
	bin := t.TempDir()
	for _, v := range versions {
		if out, err := exec.Command("go", "build", "-o", bin, "./"+v).CombinedOutput(); err != nil {
			t.Fatalf("build %s: %v\n%s", v, err, out)
		}
	}
	for _, tt := range []struct {
		line string
		want [4]int // exit codes, in the order of versions
	}{
		{"run --dry-run 2027-01-04", [4]int{0, 0, 0, 0}},
		{"run 2027-01-04 --dry-run", [4]int{2, 0, 0, 0}},
		{"run --dry-run false 2027-01-04", [4]int{2, 2, 2, 2}},
		{"run --dry-run=false 2027-01-04", [4]int{0, 0, 0, 0}},
		{"run -dry-run 2027-01-04", [4]int{0, 2, 0, 2}},
		{"run --dry 2027-01-04", [4]int{2, 2, 2, 2}},
		{"--url http://a run 2027-01-04", [4]int{2, 0, 0, 0}},
		{"run 2027-01-05", [4]int{2, 2, 2, 2}},
		{"run 2027-01-11", [4]int{1, 1, 1, 1}},
		{"run", [4]int{2, 2, 2, 2}},
		{"rum 2027-01-04", [4]int{2, 2, 2, 2}},
		{"", [4]int{2, 0, 0, 2}},
		{"--help", [4]int{0, 0, 0, 0}},
		{"run --help", [4]int{0, 0, 0, 0}},
	} {
		for i, v := range versions {
			cmd := exec.Command(filepath.Join(bin, v), strings.Fields(tt.line)...)
			out, _ := cmd.CombinedOutput()
			code := cmd.ProcessState.ExitCode()
			t.Logf("payctl %s\n[%s, exit %d] %s", tt.line, v, code, out)
			if code != tt.want[i] {
				t.Errorf("%s %s: exit %d, want %d", v, tt.line, code, tt.want[i])
			}
		}
	}
}
