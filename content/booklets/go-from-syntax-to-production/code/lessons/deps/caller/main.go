// Command caller uses the zones library and, for a reason of its own, errgroup.
package main

import (
	"fmt"
	"log"

	"example.com/zones"
	"golang.org/x/sync/errgroup"
)

func main() {
	var g errgroup.Group
	g.Go(func() error {
		fmt.Println("zone", zones.North)
		return nil
	})
	if err := g.Wait(); err != nil {
		log.Fatal(err)
	}
}
