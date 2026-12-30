// Command slowpay pays couriers one by one and can be interrupted.
package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/signal"
	"time"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	context.AfterFunc(ctx, stop) // a second Ctrl-C ends the program at once

	err := payAll(ctx, []int{206, 212, 217, 222, 230})
	switch {
	case ctx.Err() != nil && errors.Is(err, context.Cause(ctx)):
		fmt.Fprintln(os.Stderr, "slowpay:", err)
		os.Exit(130)
	case err != nil:
		fmt.Fprintln(os.Stderr, "slowpay:", err)
		os.Exit(1)
	}
}

func payAll(ctx context.Context, couriers []int) error {
	for n, courier := range couriers {
		if ctx.Err() != nil {
			return fmt.Errorf("stopped after %d of %d couriers: %w",
				n, len(couriers), context.Cause(ctx))
		}
		// Whoever we have started to pay gets all of it.
		if err := pay(context.WithoutCancel(ctx), courier); err != nil {
			return fmt.Errorf("pay courier %d: %w", courier, err)
		}
		fmt.Println("paid courier", courier)
	}
	return nil
}

// pay stands in for a call to the bank.
func pay(ctx context.Context, courier int) error {
	select {
	case <-time.After(400 * time.Millisecond):
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}
