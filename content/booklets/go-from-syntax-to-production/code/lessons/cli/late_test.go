package cli

import (
	"fmt"
	"testing"
	"time"
)

func TestOfferTTLHidesItsMistake(t *testing.T) {
	t.Setenv("DISPATCH_OFFER_TTL", "60")
	if got := offerTTL(); got != 0 {
		t.Errorf("got %v, the page says 0", got)
	}
}

func Example_missingUnit() {
	fmt.Println(time.ParseDuration("60"))
	// Output:
	// 0s time: missing unit in duration "60"
}
