package fuzzing

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"
	"unicode/utf8"

	"example.com/lessons/cli"
)

func TestPredict(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		clock := func() string { return time.Now().UTC().Format(time.TimeOnly) }
		go func() {
			time.Sleep(90 * time.Second)
			t.Log("goroutine", clock())
		}()
		t.Log("test", clock())
		time.Sleep(time.Hour)
		t.Log("test", clock())
	})
}

// Shorten is from chapter 2.
func shorten(s string, n int) string {
	for i := range s {
		if n <= 0 {
			return s[:i]
		}
		n--
	}
	return s
}

func FuzzShorten(f *testing.F) {
	f.Add("Künefe", 2)
	f.Fuzz(func(t *testing.T, s string, n int) {
		got := shorten(s, n)
		if !strings.HasPrefix(s, got) {
			t.Errorf("shorten(%q, %d) = %q, not a prefix", s, n, got)
		}
		if count := utf8.RuneCountInString(got); count > max(n, 0) {
			t.Errorf("shorten(%q, %d) = %q, %d characters", s, n, got, count)
		}
		if utf8.ValidString(s) && !utf8.ValidString(got) {
			t.Errorf("shorten(%q, %d) = %q, a broken letter", s, n, got)
		}
	})
}

func TestNag(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		start := time.Now()
		var pages []time.Duration
		answered := make(chan struct{})
		go Nag(t.Context(), 3*time.Minute, answered, func() {
			pages = append(pages, time.Since(start))
		})
		synctest.Sleep(7 * time.Minute)
		close(answered)
		synctest.Sleep(time.Hour)
		if got, want := fmt.Sprint(pages), "[0s 3m0s 6m0s]"; got != want {
			t.Errorf("paged at %s, want %s", got, want)
		}
	})
}

func TestNagStopsWithItsContext(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		ctx, cancel := context.WithTimeout(t.Context(), 4*time.Minute)
		defer cancel()
		pages := 0
		Nag(ctx, 3*time.Minute, nil, func() { pages++ })
		if pages != 2 {
			t.Errorf("%d pages in four minutes, want 2", pages)
		}
	})
}

func TestRoster(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		loads := 0
		roster := NewRoster(func() []string {
			loads++
			time.Sleep(2 * time.Second)
			return []string{"Aya", "Wim"}
		})
		start := time.Now()
		for range 3 {
			go func() {
				if names := roster.Names(); len(names) != 2 || time.Since(start) != 2*time.Second {
					t.Errorf("%q after %v", names, time.Since(start))
				}
			}()
		}
		synctest.Sleep(3 * time.Second)
		if loads != 1 {
			t.Errorf("%d loads for three callers", loads)
		}
		synctest.Sleep(time.Minute)
		roster.Names()
		if loads != 2 {
			t.Errorf("%d loads after a minute, want 2", loads)
		}
	})
}

// TestFirstMonday repeats what the fuzzer finds in first/week_test.go.
func TestFirstMonday(t *testing.T) {
	var week cli.Week
	if err := week.UnmarshalText([]byte("0001-01-01")); err != nil {
		t.Fatal(err)
	}
	if out, _ := week.MarshalText(); string(out) != "" {
		t.Errorf("came back as %q, update the solution", out)
	}
}

func FuzzFairness(f *testing.F) {
	f.Add(uint32(500), uint32(1900), uint32(600), uint32(0))
	f.Fuzz(func(t *testing.T, cents, x, y, z uint32) {
		ratios := []uint32{x, y, z}
		parts, err := Allocate(cents, ratios...)
		if err != nil {
			return
		}
		var sum uint64
		for i, part := range parts {
			sum += uint64(part)
			for j, other := range parts {
				if ratios[i] > ratios[j] && part < other {
					t.Errorf("%d by %v: %v", cents, ratios, parts)
				}
			}
		}
		if sum != uint64(cents) {
			t.Errorf("%d by %v: %v is %d", cents, ratios, parts, sum)
		}
	})
}

var names = slices.Repeat([]string{"Aya", "Joost", "Wim"}, 100)

func BenchmarkJoin(b *testing.B) {
	b.Run("grows", func(b *testing.B) {
		b.ReportAllocs()
		var line strings.Builder
		for b.Loop() {
			for _, name := range names {
				line.WriteString(name)
			}
		}
	})
	b.Run("fresh", func(b *testing.B) {
		b.ReportAllocs()
		for b.Loop() {
			var line strings.Builder
			for _, name := range names {
				line.WriteString(name)
			}
			if line.Len() == 0 {
				b.Fatal("empty")
			}
		}
	})
}

func BenchmarkCrossover(b *testing.B) {
	offers := around(600)
	work := make([]Offer, len(offers))
	for _, n := range []int{3, 30, 100, 300} {
		b.Run(fmt.Sprintf("n=%d/impl=sort", n), func(b *testing.B) {
			for b.Loop() {
				copy(work, offers)
				NearestSort(work, n)
			}
		})
		b.Run(fmt.Sprintf("n=%d/impl=scan", n), func(b *testing.B) {
			for b.Loop() {
				copy(work, offers)
				NearestScan(work, n)
			}
		})
	}
}
