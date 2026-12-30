// Command makelog prints a made-up shift log: 60 couriers, a row a minute.
package main

import (
	"flag"
	"log"
	"os"

	"example.com/lessons/streams"
)

func main() {
	days := flag.Int("days", 31, "how much of December to print, 3 MB a day")
	flag.Parse()
	if err := streams.WriteLog(os.Stdout, *days); err != nil {
		log.Fatal(err)
	}
}
