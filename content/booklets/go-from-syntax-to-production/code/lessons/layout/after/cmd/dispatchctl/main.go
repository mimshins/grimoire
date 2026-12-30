// Command dispatchctl measures the way between two points.
package main

import (
	"errors"
	"fmt"
	"io"
	"os"

	"example.com/lessons/layout/after/internal/geo"
)

func main() {
	if err := run(os.Args[1:], os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, "dispatchctl:", err)
		os.Exit(1)
	}
}

func run(args []string, out io.Writer) error {
	if len(args) != 2 {
		return errors.New("usage: dispatchctl lat,lon lat,lon")
	}
	from, err := geo.Parse(args[0])
	if err != nil {
		return err
	}
	to, err := geo.Parse(args[1])
	if err != nil {
		return err
	}
	_, err = fmt.Fprintln(out, geo.Meters(from, to), "m")
	return err
}
