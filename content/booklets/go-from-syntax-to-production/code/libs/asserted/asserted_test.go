//go:build broken

package asserted

import (
	"testing"
	"time"

	"example.com/lessons/testing/late"
	"github.com/google/go-cmp/cmp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var (
	at   = time.Date(2026, 11, 27, 18, 31, 0, 0, time.UTC)
	want = late.Order{ID: 1032018, Restaurant: "Quiet Table", ReadyAt: at}
)

func load(restaurant string, readyAt time.Time) (late.Order, error) {
	return late.Order{ID: 1032018, Restaurant: restaurant, ReadyAt: readyAt}, nil
}

func TestPlain(t *testing.T) {
	got, err := load("Quiet table", at)
	if err != nil {
		t.Fatal(err)
	}
	if diff := cmp.Diff(want, got); diff != "" {
		t.Errorf("load (-want +got):\n%s", diff)
	}
}

func TestTestify(t *testing.T) {
	got, err := load("Quiet table", at)
	require.NoError(t, err)
	assert.Equal(t, want, got)
}

func TestTimePlain(t *testing.T) {
	got, err := load("Quiet Table", at.In(time.FixedZone("CET", 3600)))
	if err != nil {
		t.Fatal(err)
	}
	if diff := cmp.Diff(want, got); diff != "" {
		t.Errorf("load (-want +got):\n%s", diff)
	}
}

func TestTimeTestify(t *testing.T) {
	got, err := load("Quiet Table", at.In(time.FixedZone("CET", 3600)))
	require.NoError(t, err)
	assert.Equal(t, want, got)
}
