// Command settings shows what dispatchctl would use, and who said so.
package main

import (
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"text/tabwriter"
	"time"

	"example.com/lessons/cli"
)

func main() {
	dir, err := os.UserConfigDir()
	if err == nil {
		err = run(os.Args[1:], os.Getenv, os.DirFS(filepath.Join(dir, "dispatchctl")), os.Stdout)
	}
	if err != nil && !errors.Is(err, flag.ErrHelp) {
		fmt.Fprintln(os.Stderr, "settings:", err)
		os.Exit(2)
	}
}

func run(args []string, getenv func(string) string, home fs.FS, stdout io.Writer) error {
	flags := flag.NewFlagSet("settings", flag.ContinueOnError)
	flags.String("url", "http://127.0.0.1:8080", "address of dispatchd")
	flags.Duration("timeout", 30*time.Second, "how long to wait for an answer")
	if err := flags.Parse(args); err != nil {
		return err
	}

	data, err := fs.ReadFile(home, "settings.json")
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	file, err := cli.ParseFile(data)
	if err != nil {
		return err
	}
	from, err := cli.Fill(flags, getenv, file)
	if err != nil {
		return err
	}

	tw := tabwriter.NewWriter(stdout, 0, 0, 2, ' ', 0)
	fmt.Fprintln(tw, "SETTING\tVALUE\tFROM")
	flags.VisitAll(func(f *flag.Flag) {
		fmt.Fprintf(tw, "%s\t%s\t%s\n", f.Name, f.Value, from[f.Name])
	})
	return tw.Flush()
}
