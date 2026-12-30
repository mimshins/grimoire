// Command withcobra is payctl with github.com/spf13/cobra.
package main

import (
	"cmp"
	"io"
	"os"

	"example.com/libs/payctl"
	"github.com/spf13/cobra"
)

func main() {
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr, os.Getenv))
}

func run(args []string, stdout, stderr io.Writer, getenv func(string) string) int {
	var req payctl.Request
	failure := payctl.ExitUsage // until a command starts

	do := func(cmd *cobra.Command, args []string) error {
		req.Command = cmd.Name()
		if err := req.Week.UnmarshalText([]byte(args[0])); err != nil {
			return err
		}
		failure = payctl.ExitFail
		return req.Do(stdout)
	}
	root := &cobra.Command{
		Use: "payctl", Short: "Pay couriers for a week", SilenceUsage: true,
	}
	root.PersistentFlags().StringVar(&req.URL, "url",
		cmp.Or(getenv("DISPATCH_URL"), payctl.DefaultURL), "address of dispatchd")
	pay := &cobra.Command{
		Use: "run WEEK", Short: "Pay the couriers for a week",
		Args: cobra.ExactArgs(1), RunE: do,
	}
	pay.Flags().BoolVar(&req.DryRun, "dry-run", false, "change nothing")
	show := &cobra.Command{
		Use: "show WEEK", Short: "List what was paid",
		Args: cobra.ExactArgs(1), RunE: do,
	}
	root.AddCommand(pay, show)

	root.SetArgs(args)
	root.SetOut(stdout)
	root.SetErr(stderr)
	if err := root.Execute(); err != nil {
		return failure
	}
	return payctl.ExitOK
}
