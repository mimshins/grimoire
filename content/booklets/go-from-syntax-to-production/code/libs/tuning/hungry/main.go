// Command hungry keeps some memory for good and makes garbage beside it.
package main

import (
	"flag"
	"fmt"
	"os"
	"runtime"
	"runtime/metrics"
	"strings"
	"time"

	"example.com/libs/tuning"
)

// position has 64 bytes.
type position struct {
	at time.Time
	_  [5]float64
}

func main() {
	live := flag.Int("live", 150, "MiB that stay in use")
	garbage := flag.Int("garbage", 4096, "MiB to allocate and drop")
	flag.Parse()
	fmt.Println(tuning.Settings())

	kept := make([]*position, *live<<20/64)
	for i := range kept {
		kept[i] = &position{at: time.Now()}
	}
	before := collections()
	start := time.Now()
	sum := 0
	for i := range *garbage * 16 {
		sum += len(answer(i))
	}
	took := time.Since(start)
	runtime.KeepAlive(kept)

	peak, err := os.ReadFile("/sys/fs/cgroup/memory.peak")
	if err != nil {
		peak = []byte("unknown")
	}
	fmt.Printf("%d MiB of garbage in %d ms, %d collections, peak %s\n",
		sum>>20, took.Milliseconds(), collections()-before,
		strings.TrimSpace(string(peak)))
	limiter := []metrics.Sample{{Name: "/gc/limiter/last-enabled:gc-cycle"}}
	metrics.Read(limiter)
	fmt.Println("collection in which the CPU limiter last stepped in:",
		limiter[0].Value.Uint64())
}

// answer makes 64 KiB that nobody needs for long.
//
//go:noinline
func answer(i int) []byte {
	text := make([]byte, 64<<10)
	for j := range text {
		text[j] = byte(i)
	}
	return text
}

func collections() uint32 {
	var m runtime.MemStats
	runtime.ReadMemStats(&m)
	return m.NumGC
}
