//go:build broken

package flaky

import (
	"slices"
	"testing"
)

func TestPageAll(t *testing.T) {
	got := PageAll([]string{"Marit", "Tomasz"}, func(string) {})
	if want := []string{"Tomasz", "Marit"}; !slices.Equal(got, want) {
		t.Errorf("PageAll = %q, want %q", got, want)
	}
}
