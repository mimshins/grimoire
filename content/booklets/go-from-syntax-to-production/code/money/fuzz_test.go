package money

import "testing"

func FuzzAllocate(f *testing.F) {
	f.Add(int64(500), int64(1), int64(1), int64(1))
	f.Add(int64(-1), int64(0), int64(7), int64(3))
	f.Add(int64(-1<<63), int64(1<<61), int64(1<<61), int64(1))
	f.Fuzz(func(t *testing.T, minor, x, y, z int64) {
		whole := New(minor, EUR)
		parts, err := whole.Allocate(x, y, z)
		if err != nil {
			t.Skip()
		}
		var sum Amount
		for i, part := range parts {
			if part.Sign()*whole.Sign() < 0 {
				t.Fatalf("part %v of %v has the wrong sign", part, whole)
			}
			if []int64{x, y, z}[i] == 0 && part.Sign() != 0 {
				t.Fatalf("ratio zero got %v", part)
			}
			if sum, err = sum.Add(part); err != nil {
				t.Fatal(err)
			}
		}
		if sum != whole {
			t.Fatalf("parts of %v add up to %v", whole, sum)
		}
	})
}
