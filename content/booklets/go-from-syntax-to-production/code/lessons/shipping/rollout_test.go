package shipping_test

import (
	"fmt"
	"testing"

	"example.com/lessons/shipping"
)

func ExampleInRollout() {
	for _, percent := range []uint32{0, 10, 50, 100} {
		var in int
		for courier := int64(200); courier < 520; courier++ {
			if shipping.InRollout("route-distance", courier, percent) {
				in++
			}
		}
		fmt.Printf("%d%%: %d of 320 couriers\n", percent, in)
	}
	// Output:
	// 0%: 0 of 320 couriers
	// 10%: 29 of 320 couriers
	// 50%: 150 of 320 couriers
	// 100%: 320 of 320 couriers
}

func TestInRolloutOnlyAdds(t *testing.T) {
	for courier := int64(200); courier < 520; courier++ {
		in := false
		for percent := range uint32(101) {
			now := shipping.InRollout("route-distance", courier, percent)
			if in && !now {
				t.Fatalf("courier %d is in at %d%% and out at %d%%", courier, percent-1, percent)
			}
			in = now
		}
		if !in {
			t.Errorf("courier %d is out at 100%%", courier)
		}
	}
}
