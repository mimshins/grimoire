// Package trackingtest is the contract every tracking.Repository keeps.
package trackingtest

import (
	"testing"
	"time"

	"example.com/dispatch/internal/geo"
	"example.com/dispatch/internal/tracking"
	"github.com/google/go-cmp/cmp"
)

// Run tests the repositories that newRepository makes. Each call must return
// an empty repository.
func Run(t *testing.T, newRepository func(*testing.T) tracking.Repository) {
	at := time.Date(2027, 1, 12, 18, 40, 0, 0, time.UTC)
	minute := func(n int) time.Time { return at.Add(time.Duration(n) * time.Minute) }
	point := func(n float64) geo.Point { return geo.Point{Lat: n, Lng: n} }

	repo := newRepository(t)
	ctx := t.Context()
	for i, courier := range []int64{212, 213, 212, 212} {
		if err := repo.Add(ctx, courier, point(float64(i)), minute(i)); err != nil {
			t.Fatal(err)
		}
	}

	// 213 was seen since then too, but nobody asks about them. 214 never was.
	latest, err := repo.Latest(ctx, []int64{212, 214}, minute(1))
	if err != nil {
		t.Fatal(err)
	}
	if diff := cmp.Diff(map[int64]geo.Point{212: point(3)}, latest); diff != "" {
		t.Errorf("Latest (-want +got):\n%s", diff)
	}

	check := func(what string, after int64, from, to time.Time, want ...geo.Point) []tracking.Position {
		t.Helper()
		got, err := repo.Between(ctx, 212, after, from, to)
		if err != nil {
			t.Fatal(err)
		}
		var points []geo.Point
		for _, p := range got {
			points = append(points, p.Point)
		}
		if diff := cmp.Diff(want, points); diff != "" {
			t.Errorf("%s (-want +got):\n%s", what, diff)
		}
		return got
	}
	all := check("everything", 0, at, time.Time{}, point(0), point(2), point(3))
	check("both ends included", 0, minute(2), minute(2), point(2))
	if len(all) == 3 {
		check("after the first", all[0].ID, at, time.Time{}, point(2), point(3))
		check("after the last", all[2].ID, at, time.Time{})
		if !all[1].At.Equal(minute(2)) || all[1].ID <= all[0].ID {
			t.Errorf("positions = %+v", all)
		}
	}
}
