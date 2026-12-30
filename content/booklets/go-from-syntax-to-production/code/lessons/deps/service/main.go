// Command service asks two zones at once how many couriers are on duty.
package main

import (
	"fmt"
	"log"
	"sync/atomic"

	"golang.org/x/sync/errgroup"
)

func onDuty(zones map[string]int) (int64, error) {
	var total atomic.Int64
	var g errgroup.Group
	for zone, couriers := range zones {
		g.Go(func() error {
			if couriers < 0 {
				return fmt.Errorf("zone %s reports %d couriers", zone, couriers)
			}
			total.Add(int64(couriers))
			return nil
		})
	}
	if err := g.Wait(); err != nil {
		return 0, err
	}
	return total.Load(), nil
}

func main() {
	total, err := onDuty(map[string]int{"north": 2, "south": 3})
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(total, "couriers on duty")
}
