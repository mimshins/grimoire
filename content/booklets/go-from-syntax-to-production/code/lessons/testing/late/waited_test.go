package late

import (
	"testing"
	"time"
)

func TestWaitedOnce(t *testing.T) {
	got := waited(49 * time.Minute)
	if want := "49 min"; got != want {
		t.Errorf("waited(49m) = %q, want %q", got, want)
	}
}

func TestWaited(t *testing.T) {
	tests := []struct {
		name string
		give time.Duration
		want string
	}{
		{"seconds are dropped", 49*time.Minute + 59*time.Second, "49 min"},
		{"a full hour", 60 * time.Minute, "1 h 0 min"},
		{"hours and minutes", 125 * time.Minute, "2 h 5 min"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := waited(tt.give); got != tt.want {
				t.Errorf("waited(%v) = %q, want %q", tt.give, got, tt.want)
			}
		})
	}
}
