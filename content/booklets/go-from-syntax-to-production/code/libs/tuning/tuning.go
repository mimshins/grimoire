// Package tuning shows which settings the Go runtime works with, for chapter 27.
package tuning

import (
	"fmt"
	"math"
	"os"
	"runtime"
	"runtime/debug"
	"runtime/metrics"
	"strconv"
	"strings"
)

// Settings returns the effective settings in one line.
func Settings() string {
	limit := "none"
	if n := debug.SetMemoryLimit(-1); n != math.MaxInt64 {
		limit = fmt.Sprintf("%d MiB", n>>20)
	}
	gogc := []metrics.Sample{{Name: "/gc/gogc:percent"}}
	metrics.Read(gogc)
	percent := "off"
	if n := gogc[0].Value.Uint64(); n != math.MaxUint64 {
		percent = strconv.FormatUint(n, 10)
	}
	return fmt.Sprintf("CPUs %d, GOMAXPROCS %d, memory limit %s, GOGC %s",
		runtime.NumCPU(), runtime.GOMAXPROCS(0), limit, percent)
}

// LimitMemory gives Go 90 percent of the container's memory, unless GOMEMLIMIT
// is set. It reads the file of cgroup v2, where a container sees its own limit.
func LimitMemory() error {
	if os.Getenv("GOMEMLIMIT") != "" {
		return nil
	}
	text, err := os.ReadFile("/sys/fs/cgroup/memory.max")
	if err != nil {
		return fmt.Errorf("reading the memory limit: %w", err)
	}
	limit := strings.TrimSpace(string(text))
	if limit == "max" {
		return nil // nobody set one
	}
	n, err := strconv.ParseInt(limit, 10, 64)
	if err != nil {
		return fmt.Errorf("reading the memory limit: %w", err)
	}
	debug.SetMemoryLimit(n / 10 * 9)
	return nil
}
