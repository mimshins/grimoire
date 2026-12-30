package rings

import (
	"context"
	"errors"
	"fmt"
	"os"
)

// shaky fails twice and then pays.
func shaky() payer {
	failures := 2
	return payerFunc(func(context.Context, string) error {
		if failures > 0 {
			failures--
			return errors.New("bank says 503")
		}
		return nil
	})
}

func Example() {
	ctx := context.Background()

	fmt.Println("log outside")
	logged(retried(shaky(), 3), os.Stdout).Pay(ctx, "payout-212")

	fmt.Println("log inside")
	retried(logged(shaky(), os.Stdout), 3).Pay(ctx, "payout-212")
	// Output:
	// log outside
	// payout-212: <nil>
	// log inside
	// payout-212: bank says 503
	// payout-212: bank says 503
	// payout-212: <nil>
}
