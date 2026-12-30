// Command limits keeps every P busy for three seconds and looks for moments in
// which the whole process stood still.
package main

import (
	"fmt"
	"os"
	"runtime"
	"strings"
	"sync/atomic"
	"time"
)

func main() {
	procs := runtime.GOMAXPROCS(0)
	fmt.Println("NumCPU", runtime.NumCPU(), "GOMAXPROCS", procs)

	var stop atomic.Bool
	for range procs - 1 {
		go func() {
			for !stop.Load() {
			}
		}()
	}

	var stops int
	var longest time.Duration
	last := time.Now()
	for end := last.Add(3 * time.Second); last.Before(end); {
		now := time.Now()
		if gap := now.Sub(last); gap > 20*time.Millisecond {
			stops++
			longest = max(longest, gap)
		}
		last = now
	}
	stop.Store(true)
	fmt.Printf("stood still %d times, at most for %d ms\n",
		stops, longest.Milliseconds())

	stat, err := os.ReadFile("/sys/fs/cgroup/cpu.stat")
	if err != nil {
		return // not in a Linux container
	}
	for line := range strings.Lines(string(stat)) {
		if strings.HasPrefix(line, "nr_") {
			fmt.Print(line)
		}
	}
}
