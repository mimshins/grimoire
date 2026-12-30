// Command run prints payouts and stops cleanly when one is wrong.
package main

import (
	"bufio"
	"errors"
	"fmt"
	"io"
	"os"
	"strconv"
)

func main() {
	if err := run([]string{"6", "4", "five"}, os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, "payout:", err)
		os.Exit(1)
	}
}

func run(shifts []string, stdout io.Writer) (err error) {
	out := bufio.NewWriter(stdout)
	defer func() { err = errors.Join(err, out.Flush()) }()

	for _, hours := range shifts {
		n, err := strconv.Atoi(hours)
		if err != nil {
			return fmt.Errorf("bad hours %q", hours)
		}
		fmt.Fprintln(out, "paid", n, "hours")
	}
	return nil
}
