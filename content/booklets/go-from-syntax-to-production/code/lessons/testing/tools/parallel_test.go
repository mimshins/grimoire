package tools

import (
	"testing"
	"time"
)

func TestLunch(t *testing.T) {
	t.Parallel()
	time.Sleep(200 * time.Millisecond)
}

func TestSetup(t *testing.T) {
	time.Sleep(100 * time.Millisecond)
}

func TestDinner(t *testing.T) {
	t.Parallel()
	time.Sleep(200 * time.Millisecond)
}
