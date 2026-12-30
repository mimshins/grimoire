package flaky

import (
	"testing"

	"github.com/google/go-cmp/cmp"
	"github.com/google/go-cmp/cmp/cmpopts"
)

func TestEverybodyIsPaged(t *testing.T) {
	want := []string{"Marit", "Tomasz"}
	got := PageAll(want, func(string) {})
	anyOrder := cmpopts.SortSlices(func(a, b string) bool { return a < b })
	if diff := cmp.Diff(want, got, anyOrder); diff != "" {
		t.Errorf("paged (-want +got):\n%s", diff)
	}
}
