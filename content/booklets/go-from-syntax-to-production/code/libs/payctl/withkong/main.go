// Command withkong is payctl with github.com/alecthomas/kong.
package main

import (
	"fmt"
	"io"
	"os"

	"example.com/libs/payctl"
	"github.com/alecthomas/kong"
)

type commandLine struct {
	URL string `env:"DISPATCH_URL" default:"${url}" help:"Address of dispatchd."`

	Run  runCmd  `cmd:"" help:"Pay the couriers for a week."`
	Show showCmd `cmd:"" help:"List what was paid."`
}

type runCmd struct {
	Week   payctl.Week `arg:"" help:"The Monday of the week."`
	DryRun bool        `help:"Change nothing."`
}

func (c *runCmd) Run(all *commandLine, stdout io.Writer) error {
	req := payctl.Request{
		Command: "run", Week: c.Week, DryRun: c.DryRun, URL: all.URL,
	}
	return req.Do(stdout)
}

type showCmd struct {
	Week payctl.Week `arg:"" help:"The Monday of the week."`
}

func (c *showCmd) Run(all *commandLine, stdout io.Writer) error {
	return payctl.Request{Command: "show", Week: c.Week, URL: all.URL}.Do(stdout)
}

func main() {
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr))
}

func run(args []string, stdout, stderr io.Writer) int {
	var line commandLine
	parser, err := kong.New(&line,
		kong.Name("payctl"), kong.Description("Pay couriers for a week."),
		kong.Writers(stdout, stderr), kong.Vars{"url": payctl.DefaultURL},
		kong.BindTo(stdout, (*io.Writer)(nil)))
	if err != nil {
		panic(err) // the struct above is wrong
	}
	ctx, err := parser.Parse(args)
	if err != nil {
		fmt.Fprintln(stderr, "payctl:", err)
		return payctl.ExitUsage
	}
	if err := ctx.Run(); err != nil {
		fmt.Fprintln(stderr, "payctl:", err)
		return payctl.ExitFail
	}
	return payctl.ExitOK
}
