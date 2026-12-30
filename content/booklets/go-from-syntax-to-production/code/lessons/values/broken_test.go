package values

import (
	"os"
	"os/exec"
	"strings"
	"testing"
)

// TestBroken checks the messages that the chapter prints for code that the
// compiler or go vet refuses.
func TestBroken(t *testing.T) {
	for name, want := range map[string]string{
		"mixed":   "invalid operation: meters / minutes (mismatched types int and float64)",
		"seconds": "invalid operation: seconds * time.Second (mismatched types int and time.Duration)",
		"tip":     "cannot use new(500) (value of type *int) as *int64 value in struct literal",
		"clamp":   "invalid operation: cannot call min (variable of type int): int is not a function",
		"ignored": "declared and not used: zone",
	} {
		out, err := exec.Command("go", "build", "-tags=broken", "-o", os.DevNull, "./broken/"+name).CombinedOutput()
		if err == nil || !strings.Contains(string(out), want) {
			t.Errorf("%s: got %q, want %q", name, out, want)
		}
	}
	out, _ := exec.Command("go", "vet", "-tags=broken", "./broken/vet").CombinedOutput()
	for _, want := range []string{
		"call to time.Since is not deferred",
		"conversion from int to string yields a string of one rune, not a string of digits",
	} {
		if !strings.Contains(string(out), want) {
			t.Errorf("vet: got %q, want %q", out, want)
		}
	}
}
