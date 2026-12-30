// Command std is payctl with the standard library.
package main

import (
	"cmp"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"strings"

	"example.com/libs/payctl"
)

const usage = `usage: payctl <command> [flags] WEEK

commands:
  run    pay the couriers for a week
  show   list what was paid
`

func main() {
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr, os.Getenv))
}

func run(args []string, stdout, stderr io.Writer, getenv func(string) string) int {
	if len(args) == 0 {
		fmt.Fprint(stderr, usage)
		return payctl.ExitUsage
	}
	if args[0] == "help" || args[0] == "-h" || args[0] == "--help" {
		fmt.Fprint(stdout, usage)
		return payctl.ExitOK
	}
	req := payctl.Request{Command: args[0]}
	flags := flag.NewFlagSet("payctl "+req.Command, flag.ContinueOnError)
	var messages strings.Builder // help or a complaint, known after Parse
	flags.SetOutput(&messages)
	flags.StringVar(&req.URL, "url", cmp.Or(getenv("DISPATCH_URL"), payctl.DefaultURL),
		"address of dispatchd")
	switch req.Command {
	case "run":
		flags.BoolVar(&req.DryRun, "dry-run", false, "change nothing")
	case "show":
	default:
		fmt.Fprintf(stderr, "payctl: unknown command %q\n%s", req.Command, usage)
		return payctl.ExitUsage
	}

	if err := flags.Parse(args[1:]); errors.Is(err, flag.ErrHelp) {
		fmt.Fprint(stdout, &messages)
		return payctl.ExitOK
	} else if err != nil {
		fmt.Fprint(stderr, &messages)
		return payctl.ExitUsage
	}
	if flags.NArg() != 1 {
		fmt.Fprintf(stderr, "payctl %s: want one WEEK after the flags, got %q\n",
			req.Command, flags.Args())
		return payctl.ExitUsage
	}
	if err := req.Week.UnmarshalText([]byte(flags.Arg(0))); err != nil {
		fmt.Fprintf(stderr, "payctl %s: %v\n", req.Command, err)
		return payctl.ExitUsage
	}
	if err := req.Do(stdout); err != nil {
		fmt.Fprintf(stderr, "payctl %s: %v\n", req.Command, err)
		return payctl.ExitFail
	}
	return payctl.ExitOK
}
