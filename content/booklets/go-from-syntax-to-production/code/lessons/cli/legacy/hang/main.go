//go:build unix

// Command hang gives a command 200 ms, and shows how long that takes.
package main

import (
	"context"
	"fmt"
	"os/exec"
	"time"
)

func main() {
	for _, delay := range []time.Duration{0, 100 * time.Millisecond} {
		ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
		cmd := exec.CommandContext(ctx, "sh", "-c", "sleep 3 & wait")
		cmd.WaitDelay = delay
		start := time.Now()
		_, err := cmd.Output()
		cancel()
		fmt.Printf("WaitDelay %-5v  returned after %v: %v\n",
			delay, time.Since(start).Round(100*time.Millisecond), err)
	}
}
