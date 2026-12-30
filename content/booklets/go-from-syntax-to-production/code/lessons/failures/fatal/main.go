// Command fatal prints payouts and loses them when one is wrong.
package main

import (
	"bufio"
	"fmt"
	"log"
	"os"
	"strconv"
)

func main() {
	log.SetFlags(0)
	out := bufio.NewWriter(os.Stdout)
	defer out.Flush()

	for _, hours := range []string{"6", "4", "five"} {
		n, err := strconv.Atoi(hours)
		if err != nil {
			log.Fatalf("bad hours %q", hours)
		}
		fmt.Fprintln(out, "paid", n, "hours")
	}
}
