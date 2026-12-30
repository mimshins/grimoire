//go:build broken

package main

import (
	"fmt"
	"time"
)

func main() {
	start := time.Now()
	defer fmt.Println("payout took", time.Since(start))

	courier := 212
	fmt.Println("courier " + string(courier))
}
