//go:build broken

// Command lostcancel throws away the function that ends a context.
package main

import (
	"context"
	"fmt"
	"time"
)

func main() {
	ctx, _ := context.WithTimeout(context.Background(), 5*time.Second)
	fmt.Println(ctx.Err())
}
