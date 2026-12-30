// Package accesstest is the contract every access.Repository keeps.
package accesstest

import (
	"context"
	"errors"
	"slices"
	"sync"
	"testing"
	"time"

	"example.com/dispatch/internal/access"
)

// Run tests the repositories that newRepository makes. Each call must return an
// empty repository that knows exactly the given PIN hashes.
func Run(t *testing.T, newRepository func(*testing.T, map[int64]string) access.Repository) {
	at := time.Date(2027, 1, 12, 18, 40, 0, 0, time.UTC)

	t.Run("PIN hashes", func(t *testing.T) {
		repo := newRepository(t, map[int64]string{212: "hash"})
		if got, err := repo.PINHash(t.Context(), 212); err != nil || got != "hash" {
			t.Errorf("PINHash = %q, %v", got, err)
		}
		if _, err := repo.PINHash(t.Context(), 999); !errors.Is(err, access.ErrNotFound) {
			t.Errorf("PINHash of a stranger = %v", err)
		}
	})

	t.Run("attempts", func(t *testing.T) {
		repo, ctx := newRepository(t, nil), t.Context()
		count := func(courier int64, after time.Duration, want int) {
			t.Helper()
			got, err := repo.Attempt(ctx, courier, at.Add(after), time.Minute)
			if err != nil || got != want {
				t.Errorf("Attempt(%d) at +%v = %d, %v; want %d", courier, after, got, err, want)
			}
		}
		count(212, 0, 1)
		count(212, 59*time.Second, 2) // the window runs from the first attempt
		count(999, 0, 1)
		count(212, time.Minute, 1)
		count(212, time.Minute, 2)
		if err := repo.ResetAttempts(ctx, 212); err != nil {
			t.Fatal(err)
		}
		count(212, time.Minute, 1)
		count(999, time.Second, 2)
	})

	t.Run("concurrent attempts are all counted", func(t *testing.T) {
		repo := newRepository(t, nil)
		counts := make([]int, 8)
		var wg sync.WaitGroup
		for i := range counts {
			wg.Go(func() {
				n, err := repo.Attempt(context.Background(), 212, at, time.Minute)
				if err != nil {
					t.Error(err)
				}
				counts[i] = n
			})
		}
		wg.Wait()
		slices.Sort(counts)
		if !slices.Equal(counts, []int{1, 2, 3, 4, 5, 6, 7, 8}) {
			t.Errorf("counts = %v", counts)
		}
	})

	t.Run("sessions", func(t *testing.T) {
		repo, ctx := newRepository(t, nil), t.Context()
		first, second := access.TokenHash{1}, access.TokenHash{2}
		expires := at.Add(time.Hour)
		if err := repo.SaveSession(ctx, first, 212, at, expires); err != nil {
			t.Fatal(err)
		}
		if err := repo.SaveSession(ctx, second, 213, at, expires); err != nil {
			t.Fatal(err)
		}
		want := func(token access.TokenHash, now time.Time, courier int64) {
			t.Helper()
			got, err := repo.Session(ctx, token, now)
			if got != courier || (courier == 0) != errors.Is(err, access.ErrNotFound) {
				t.Errorf("Session = %d, %v; want %d", got, err, courier)
			}
		}
		want(first, at, 212)
		want(second, at, 213)
		want(access.TokenHash{3}, at, 0)
		want(first, expires, 0)
		if err := repo.DeleteSession(ctx, first); err != nil {
			t.Fatal(err)
		}
		want(first, at, 0)
		want(second, at, 213)
		if err := repo.DeleteSession(ctx, first); err != nil {
			t.Errorf("DeleteSession twice = %v", err)
		}
	})
}
