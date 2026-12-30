//go:build broken

package first

import (
	"slices"
	"testing"
)

func TestSplit(t *testing.T) {
	for _, tt := range []struct {
		cents        int64
		meters, want []int64
	}{
		{500, []int64{1900, 600}, []int64{380, 120}},
		{500, []int64{1, 1, 1}, []int64{167, 167, 166}},
		{250, []int64{800}, []int64{250}},
		{0, []int64{1900, 600}, []int64{0, 0}},
	} {
		if got := Split(tt.cents, tt.meters...); !slices.Equal(got, tt.want) {
			t.Errorf("Split(%d, %v) = %v, want %v", tt.cents, tt.meters, got, tt.want)
		}
	}
}

func checkSplit(t *testing.T, cents, x, y, z int64) {
	if x < 0 || y < 0 || z < 0 {
		t.Skip("nobody rides backwards")
	}
	meters := []int64{x, y, z}
	parts := Split(cents, meters...)
	var sum int64
	for i, part := range parts {
		if meters[i] == 0 && part != 0 {
			t.Errorf("Split(%d, %v) = %v, a tip for 0 meters", cents, meters, parts)
		}
		sum += part
	}
	if sum != cents {
		t.Errorf("Split(%d, %v) = %v, which adds up to %d", cents, meters, parts, sum)
	}
}

func FuzzSplit(f *testing.F) {
	f.Add(int64(500), int64(1900), int64(600), int64(1))
	f.Fuzz(checkSplit)
}

func FuzzSplitNearZero(f *testing.F) {
	f.Add(int64(5), int64(1), int64(2), int64(3))
	f.Fuzz(checkSplit)
}

// FuzzSplitTips leaves the refunds out, to see what else is wrong.
func FuzzSplitTips(f *testing.F) {
	f.Add(int64(5), int64(1), int64(2), int64(3))
	f.Fuzz(func(t *testing.T, cents, x, y, z int64) {
		if cents < 0 {
			t.Skip("a refund")
		}
		checkSplit(t, cents, x, y, z)
	})
}
