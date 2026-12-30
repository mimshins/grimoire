// Command flight keeps a recording of its last seconds, and saves it when a
// request was slow.
package main

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"os"
	"runtime/metrics"
	"runtime/trace"
	"sync"
	"time"
)

const slow = 100 * time.Millisecond

func main() {
	if err := run("slow.trace"); err != nil {
		fmt.Fprintln(os.Stderr, "flight:", err)
		os.Exit(1)
	}
}

func run(path string) error {
	recorder := trace.NewFlightRecorder(trace.FlightRecorderConfig{
		MinAge:   2 * time.Second,
		MaxBytes: 16 << 20,
	})
	if err := recorder.Start(); err != nil {
		return err
	}
	defer recorder.Stop()

	var estimates sync.WaitGroup
	defer estimates.Wait()
	for i := range 100 {
		if i == 50 {
			estimates.Go(estimateEverybody)
		}
		start := time.Now()
		accept()
		if took := time.Since(start); took > slow {
			fmt.Printf("accept %d took %d ms\n", i, took.Milliseconds())
			fmt.Printf("99%% waited less than %.1f ms for a processor\n",
				1000*quantile(waits(), 0.99))
			return save(recorder, path)
		}
	}
	return errors.New("no request was slow")
}

// accept stands for a request with three rounds of questions for the database.
func accept() {
	for range 3 {
		var questions sync.WaitGroup
		for range 5 {
			questions.Go(func() { time.Sleep(time.Millisecond) })
		}
		questions.Wait()
	}
}

// estimateEverybody works out a route for everybody on duty, all at once.
func estimateEverybody() {
	var couriers sync.WaitGroup
	for range 60 {
		couriers.Go(estimateRoute)
	}
	couriers.Wait()
}

func estimateRoute() {
	sum := sha256.Sum256(nil)
	for range 1_000_000 {
		sum = sha256.Sum256(sum[:])
	}
}

func save(recorder *trace.FlightRecorder, path string) error {
	file, err := os.Create(path)
	if err != nil {
		return err
	}
	n, err := recorder.WriteTo(file)
	if err := errors.Join(err, file.Close()); err != nil {
		return fmt.Errorf("save recording: %w", err)
	}
	fmt.Printf("saved %d KB to %s\n", n>>10, path)
	return nil
}

// waits returns how long goroutines that could run waited for a processor.
func waits() *metrics.Float64Histogram {
	sample := []metrics.Sample{{Name: "/sched/latencies:seconds"}}
	metrics.Read(sample)
	return sample[0].Value.Float64Histogram()
}

// quantile returns an upper bound for the given share of the values in h.
func quantile(h *metrics.Float64Histogram, share float64) float64 {
	var total, seen uint64
	for _, n := range h.Counts {
		total += n
	}
	for i, n := range h.Counts {
		seen += n
		if float64(seen) >= share*float64(total) {
			return h.Buckets[i+1]
		}
	}
	return 0
}
