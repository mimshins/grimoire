// Command october is the first dispatchctl, with the bug that paid 300 people.
package main

import (
	"flag"
	"fmt"
	"log"
	"os"
)

type payment struct {
	courier int
	amount  string
}

func main() {
	log.SetFlags(0)
	if len(os.Args) < 2 || os.Args[1] != "payout" {
		log.Fatal("usage: dispatchctl payout [--dry-run] WEEK")
	}
	flags := flag.NewFlagSet("payout", flag.ExitOnError)
	dryRun := flags.Bool("dry-run", false, "show the payments, send nothing")
	flags.Parse(os.Args[2:])

	payments := calculate(flags.Arg(0))
	for _, p := range payments {
		fmt.Println(p.courier, p.amount)
	}
	if !*dryRun {
		send(payments)
	}
}

// calculate stands in for Marit's script, which the real one started.
func calculate(string) []payment {
	return []payment{{206, "161.10 EUR"}, {212, "180.24 EUR"}, {217, "94.38 EUR"}}
}

// send stands in for the bank.
func send(payments []payment) {
	fmt.Fprintln(os.Stderr, "test bank: received", len(payments), "payments")
}
