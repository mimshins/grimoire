// Command pause is a small server with a big job in the background. The job
// starts every five seconds, and somebody who asks for a position in the
// meantime has to wait.
package main

import (
	"flag"
	"fmt"
	"log"
	"math"
	"math/rand/v2"
	"net/http"
	"runtime/metrics"
	"sync"
	"time"
)

type point struct{ X, Y float64 }

const zones = 40

// history returns where the last orders of a zone went.
func history(zone int) []point {
	random := rand.New(rand.NewPCG(1, uint64(zone)))
	orders := make([]point, 5000)
	for i := range orders {
		orders[i] = point{random.Float64() * 100, random.Float64() * 100}
	}
	return orders
}

// waitingSpot tries every point of a grid and returns the one from which the
// orders were closest.
func waitingSpot(orders []point) point {
	best, least := point{}, math.Inf(1)
	for x := range 100 {
		for y := range 100 {
			here, total := point{float64(x), float64(y)}, 0.0
			for _, o := range orders {
				dx, dy := o.X-here.X, o.Y-here.Y
				total += math.Sqrt(dx*dx + dy*dy)
			}
			if total < least {
				best, least = here, total
			}
		}
	}
	return best
}

func allAtOnce() [zones]point {
	var spots [zones]point
	var wg sync.WaitGroup
	for zone := range zones {
		wg.Go(func() { spots[zone] = waitingSpot(history(zone)) })
	}
	wg.Wait()
	return spots
}

func oneByOne() [zones]point {
	var spots [zones]point
	for zone := range zones {
		spots[zone] = waitingSpot(history(zone))
	}
	return spots
}

// longest finds the longest time in a histogram of the runtime, rounded down to
// the start of its bucket.
func longest(name string) time.Duration {
	s := []metrics.Sample{{Name: name}}
	metrics.Read(s)
	h := s[0].Value.Float64Histogram()
	for i := len(h.Counts) - 1; i > 0; i-- {
		if h.Counts[i] > 0 {
			return time.Duration(h.Buckets[i] * float64(time.Second)).Round(time.Microsecond)
		}
	}
	return 0
}

func main() {
	slow := flag.Bool("one-by-one", false, "use one goroutine for all zones")
	flag.Parse()
	compute := allAtOnce
	if *slow {
		compute = oneByOne
	}

	http.HandleFunc("GET /couriers/212", func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprintln(w, "52.0907 5.1214")
	})
	go func() {
		for range time.Tick(5 * time.Second) {
			start := time.Now()
			compute()
			log.Printf("40 zones in %d ms", time.Since(start).Milliseconds())
			log.Println("longest wait for a P:", longest("/sched/latencies:seconds"))
			log.Println("longest GC pause:    ", longest("/sched/pauses/total/gc:seconds"))
		}
	}()
	log.Fatal(http.ListenAndServe("localhost:8126", nil))
}
