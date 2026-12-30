// Package rings wraps one small interface in others.
package rings

import (
	"context"
	"fmt"
	"io"
)

type payer interface {
	Pay(ctx context.Context, key string) error
}

// payerFunc lets a function be a payer.
type payerFunc func(ctx context.Context, key string) error

func (f payerFunc) Pay(ctx context.Context, key string) error {
	return f(ctx, key)
}

func logged(next payer, out io.Writer) payer {
	return payerFunc(func(ctx context.Context, key string) error {
		err := next.Pay(ctx, key)
		fmt.Fprintf(out, "%s: %v\n", key, err)
		return err
	})
}

func retried(next payer, tries int) payer {
	return payerFunc(func(ctx context.Context, key string) (err error) {
		for range tries {
			if err = next.Pay(ctx, key); err == nil {
				return nil
			}
		}
		return err
	})
}
