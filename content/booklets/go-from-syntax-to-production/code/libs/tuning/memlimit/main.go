// Command memlimit prints the settings of a program that uses automemlimit.
package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"time"

	"github.com/KimMachineGun/automemlimit/memlimit"

	"example.com/libs/tuning"
)

func main() {
	watch := flag.Duration("watch", 0, "print again after this time")
	refresh := flag.Duration("refresh", 0, "read the limit again this often")
	flag.Parse()
	ctx, stop := context.WithCancel(context.Background())
	defer stop()
	_, err := memlimit.Set(memlimit.WithRefreshInterval(ctx, *refresh))
	if err != nil {
		log.Print(err) // the program runs without a limit, as before
	}
	fmt.Println(tuning.Settings())
	if *watch > 0 {
		time.Sleep(*watch)
		fmt.Println(tuning.Settings())
	}
}
