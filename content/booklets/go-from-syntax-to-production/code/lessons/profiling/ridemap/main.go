// Command ridemap counts where the couriers rode in 2026, by zone.
package main

import (
	"errors"
	"flag"
	"fmt"
	"os"
	"runtime/pprof"
	"time"

	"example.com/lessons/profiling"
)

func main() {
	path := flag.String("cpuprofile", "", "write a CPU profile to `file`")
	flag.Parse()
	if err := run(*path); err != nil {
		fmt.Fprintln(os.Stderr, "ridemap:", err)
		os.Exit(1)
	}
}

func run(path string) (err error) {
	areas, year := profiling.City(), profiling.Year(120_000)
	if path != "" {
		file, err := os.Create(path)
		if err != nil {
			return err
		}
		if err := pprof.StartCPUProfile(file); err != nil {
			return errors.Join(err, file.Close())
		}
		defer func() {
			pprof.StopCPUProfile()
			err = errors.Join(err, file.Close())
		}()
	}
	start := time.Now()
	var counts []int
	for range 5 {
		counts = profiling.RideMap(areas, year)
	}
	fmt.Println("positions in the first four zones:", counts[:4])
	fmt.Println("milliseconds for one map:", time.Since(start).Milliseconds()/5)
	return nil
}
