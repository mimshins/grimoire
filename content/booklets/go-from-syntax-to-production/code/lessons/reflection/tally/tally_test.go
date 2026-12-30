package tally

import (
	"fmt"
	"io"
	"maps"
	"math/rand/v2"
	"slices"
	"strings"
	"testing"
)

// trial is 12,000 reports from the phones of four couriers, in no fixed order.
var trial = func() string {
	names := []string{"Lotte\n", "Hamza\n", "Joost\n", "Wim\n"}
	random := rand.New(rand.NewPCG(18, 40))
	var b strings.Builder
	for range 12_000 {
		b.WriteString(names[random.N(len(names))])
	}
	return b.String()
}()

func Example() {
	short, _ := Clever(strings.NewReader("Lotte\nHamza\nJoost\nWim\n"))
	fmt.Println(short)

	plain, _ := Plain(strings.NewReader(trial))
	fmt.Println(plain)
	// Output:
	// map[Hamza:1 Joost:1 Lotte:1 Wim:1]
	// map[Hamza:3022 Joost:3015 Lotte:3013 Wim:2950]
}

func TestCleverIsWrong(t *testing.T) {
	counts, err := Clever(strings.NewReader(trial))
	if err != nil {
		t.Fatal(err)
	}
	if len(counts) == 4 {
		t.Error("Clever counted correctly, and the chapter says that it can't")
	}
	t.Logf("%d couriers: %q", len(counts), slices.Compact(slices.Sorted(maps.Keys(counts))))
}

func TestSound(t *testing.T) {
	counts, err := Sound(strings.NewReader(trial))
	if err != nil {
		t.Fatal(err)
	}
	want, err := Plain(strings.NewReader(trial))
	if err != nil || len(counts) != len(want) {
		t.Fatalf("%v, %v", counts, err)
	}
	for name, n := range counts {
		if *n != want[name] {
			t.Errorf("%s: %d, want %d", name, *n, want[name])
		}
	}
}

func BenchmarkTally(b *testing.B) {
	b.Run("Plain", func(b *testing.B) { measure(b, Plain) })
	b.Run("Clever", func(b *testing.B) { measure(b, Clever) })
	b.Run("Sound", func(b *testing.B) { measure(b, Sound) })
}

func measure[V any](b *testing.B, count func(io.Reader) (V, error)) {
	b.ReportAllocs()
	for b.Loop() {
		if _, err := count(strings.NewReader(trial)); err != nil {
			b.Fatal(err)
		}
	}
}
