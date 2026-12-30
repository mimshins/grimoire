//go:build broken

package main

import "context"

type texter interface {
	Text(ctx context.Context, phone, message string) error
}

func remind(ctx context.Context, t *texter) error {
	return t.Text(ctx, "0612", "Your shift starts at five.")
}

func main() {}
