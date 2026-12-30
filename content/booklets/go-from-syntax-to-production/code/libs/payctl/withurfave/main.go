// Command withurfave is payctl with github.com/urfave/cli/v3.
package main

import (
	"context"
	"fmt"
	"io"
	"os"

	"example.com/libs/payctl"
	"github.com/urfave/cli/v3"
)

func main() {
	os.Exit(run(context.Background(), os.Args, os.Stdout, os.Stderr))
}

func run(ctx context.Context, args []string, stdout, stderr io.Writer) int {
	failure := payctl.ExitUsage // until a command starts

	do := func(_ context.Context, cmd *cli.Command) error {
		req := payctl.Request{
			Command: cmd.Name, DryRun: cmd.Bool("dry-run"), URL: cmd.String("url"),
		}
		if cmd.NArg() != 1 {
			return fmt.Errorf("want one WEEK, got %q", cmd.Args().Slice())
		}
		if err := req.Week.UnmarshalText([]byte(cmd.Args().First())); err != nil {
			return err
		}
		failure = payctl.ExitFail
		return req.Do(stdout)
	}
	root := &cli.Command{
		Name: "payctl", Usage: "pay couriers for a week",
		Writer: stdout, ErrWriter: stderr,
		Suggest: true, EnableShellCompletion: true, // both are off by default
		// Without this the library calls os.Exit itself for some errors.
		ExitErrHandler: func(context.Context, *cli.Command, error) {},
		Flags: []cli.Flag{&cli.StringFlag{
			Name: "url", Value: payctl.DefaultURL, Usage: "address of dispatchd",
			Sources: cli.EnvVars("DISPATCH_URL"),
		}},
		Commands: []*cli.Command{
			{
				Name: "run", Usage: "pay the couriers for a week",
				ArgsUsage: "WEEK", Action: do,
				Flags: []cli.Flag{&cli.BoolFlag{Name: "dry-run", Usage: "change nothing"}},
			},
			{Name: "show", Usage: "list what was paid", ArgsUsage: "WEEK", Action: do},
		},
	}
	if err := root.Run(ctx, args); err != nil {
		fmt.Fprintln(stderr, "payctl:", err)
		return failure
	}
	return payctl.ExitOK
}
