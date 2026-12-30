// Command plain prints the settings of a Go program that uses no library.
package main

import (
	"flag"
	"fmt"
	"log"
	"time"

	"example.com/libs/tuning"
)

func main() {
	own := flag.Bool("own", false, "take the memory limit from the container")
	watch := flag.Duration("watch", 0, "print again after this time")
	flag.Parse()
	if *own {
		if err := tuning.LimitMemory(); err != nil {
			log.Fatal(err)
		}
	}
	fmt.Println(tuning.Settings())
	if *watch > 0 {
		time.Sleep(*watch)
		fmt.Println(tuning.Settings())
	}
}
