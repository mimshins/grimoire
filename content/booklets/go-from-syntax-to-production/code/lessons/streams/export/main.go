// Command export writes the insured minutes of a shift log to a compressed file,
// and says how much memory that took.
package main

import (
	"flag"
	"fmt"
	"log"
	"runtime"

	"example.com/lessons/streams"
)

func main() {
	whole := flag.Bool("whole", false, "read the whole log into memory first")
	flag.Parse()
	if flag.NArg() != 2 {
		log.Fatal("usage: export [-whole] log.csv export.csv.gz")
	}
	export := streams.ExportFile
	if *whole {
		export = streams.ExportWhole
	}
	insured, err := export(flag.Arg(1), flag.Arg(0))
	if err != nil {
		log.Fatal(err)
	}

	var m runtime.MemStats
	runtime.ReadMemStats(&m)
	fmt.Printf("%d insured minutes, %d MB of memory\n", insured, m.Sys/1_000_000)
}
