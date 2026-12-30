//go:build broken

package tagged

import "testing"

func TestDescribe(t *testing.T) {
	if got, want := (Shift{Courier: "Wim", Orders: 4}).Describe(), "Wim has 4 orders"; got != want {
		t.Errorf("Describe() = %q, want %q", got, want)
	}
}
