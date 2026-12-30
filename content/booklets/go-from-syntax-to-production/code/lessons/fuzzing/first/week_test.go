//go:build broken

package first

import (
	"testing"

	"example.com/lessons/cli"
)

// FuzzWeek fails for the one Monday that is also the zero time.
func FuzzWeek(f *testing.F) {
	f.Add("2027-01-04")
	f.Fuzz(func(t *testing.T, text string) {
		var week cli.Week
		if week.UnmarshalText([]byte(text)) != nil {
			return
		}
		if out, err := week.MarshalText(); string(out) != text || err != nil {
			t.Errorf("%q came back as %q, %v", text, out, err)
		}
	})
}
