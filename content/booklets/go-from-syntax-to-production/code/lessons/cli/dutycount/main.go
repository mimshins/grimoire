// Command dutycount counts the couriers per zone in lists such as "212 centre".
package main

import (
	"bufio"
	"encoding/json/v2"
	"errors"
	"flag"
	"fmt"
	"io"
	"maps"
	"os"
	"slices"
	"strings"
	"text/tabwriter"
)

func main() {
	os.Exit(run(os.Args[1:], os.Stdin, os.Stdout, os.Stderr))
}

func run(args []string, stdin io.Reader, stdout, stderr io.Writer) int {
	flags := flag.NewFlagSet("dutycount", flag.ContinueOnError)
	var messages strings.Builder // help or a complaint, known after Parse
	flags.SetOutput(&messages)
	asJSON := flags.Bool("json", false, "print the counts as JSON")
	if err := flags.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			fmt.Fprint(stdout, &messages)
			return 0
		}
		fmt.Fprint(stderr, &messages)
		return 2
	}

	files := flags.Args()
	if len(files) == 0 {
		files = []string{"-"}
	}
	perZone := map[string]int{}
	for _, name := range files {
		if err := countFile(perZone, name, stdin, stderr); err != nil {
			fmt.Fprintln(stderr, "dutycount:", err)
			return 1
		}
	}
	if err := write(stdout, perZone, *asJSON); err != nil {
		fmt.Fprintln(stderr, "dutycount:", err)
		return 1
	}
	return 0
}

// countFile counts one file. The name "-" stands for stdin.
func countFile(perZone map[string]int, name string, stdin io.Reader, stderr io.Writer) error {
	if name == "-" {
		return count(perZone, "stdin", stdin, stderr)
	}
	f, err := os.Open(name)
	if err != nil {
		return err
	}
	defer f.Close()
	return count(perZone, name, f, stderr)
}

func count(perZone map[string]int, name string, r io.Reader, stderr io.Writer) error {
	lines := bufio.NewScanner(r)
	for n := 1; lines.Scan(); n++ {
		_, zone, ok := strings.Cut(strings.TrimSpace(lines.Text()), " ")
		if !ok {
			fmt.Fprintf(stderr, "%s:%d: no zone in %q, skipped\n", name, n, lines.Text())
			continue
		}
		perZone[zone]++
	}
	return lines.Err()
}

func write(w io.Writer, perZone map[string]int, asJSON bool) error {
	if asJSON {
		data, err := json.Marshal(perZone, json.Deterministic(true))
		if err != nil {
			return err
		}
		_, err = fmt.Fprintf(w, "%s\n", data)
		return err
	}
	tw := tabwriter.NewWriter(w, 0, 0, 2, ' ', 0)
	fmt.Fprintln(tw, "ZONE\tCOURIERS")
	for _, zone := range slices.Sorted(maps.Keys(perZone)) {
		fmt.Fprintf(tw, "%s\t%d\n", zone, perZone[zone])
	}
	return tw.Flush()
}
