package cli

import (
	"flag"
	"fmt"
	"io"
	"os"
	"strconv"
	"strings"
)

func Example_stops() {
	for _, line := range []string{
		"--dry-run 2026-10-12",
		"2026-10-12 --dry-run",
		"--dry-run false 2026-10-12",
		"--dry-run=false 2026-10-12",
	} {
		flags := flag.NewFlagSet("payout", flag.ContinueOnError)
		dryRun := flags.Bool("dry-run", false, "")
		err := flags.Parse(strings.Fields(line))
		fmt.Printf("%-27s %-5t %q %v\n", line, *dryRun, flags.Args(), err)
	}
	// Output:
	// --dry-run 2026-10-12        true  ["2026-10-12"] <nil>
	// 2026-10-12 --dry-run        false ["2026-10-12" "--dry-run"] <nil>
	// --dry-run false 2026-10-12  true  ["false" "2026-10-12"] <nil>
	// --dry-run=false 2026-10-12  false ["2026-10-12"] <nil>
}

func Example_octal() {
	flags := flag.NewFlagSet("offers", flag.ContinueOnError)
	courier := flags.Int64("courier", 0, "courier `ID`")
	err := flags.Parse([]string{"--courier", "0212"})
	fmt.Println(*courier, err)
	// Output:
	// 138 <nil>
}

func Example_week() {
	flags := flag.NewFlagSet("payouts run", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	var week Week
	flags.TextVar(&week, "week", Week{}, "the `MONDAY` of the week")

	fmt.Println(flags.Parse([]string{"--week", "2027-01-12"}))
	fmt.Println(flags.Parse([]string{"--week", "last"}))
	// Output:
	// invalid value "2027-01-12" for flag -week: that is a Tuesday, want a Monday
	// invalid value "last" for flag -week: want a date such as 2027-01-04
}

func Example_repeated() {
	flags := flag.NewFlagSet("offers", flag.ContinueOnError)
	last := flags.Int64("order", 0, "order `ID`")
	var couriers []int64
	flags.Func("courier", "courier `ID`, may be repeated", func(s string) error {
		id, err := strconv.ParseInt(s, 10, 64)
		if err != nil {
			return err
		}
		couriers = append(couriers, id)
		return nil
	})
	err := flags.Parse(strings.Fields("--order 1 --order 2 --courier 212 --courier 0217"))
	fmt.Println(*last, couriers, err)
	// Output:
	// 2 [212 217] <nil>
}

func Example_help() {
	flags := flag.NewFlagSet("payouts run", flag.ContinueOnError)
	flags.SetOutput(os.Stdout)
	var week Week
	flags.TextVar(&week, "week", Week{}, "the `MONDAY` of the week")
	flags.Bool("dry-run", false, "say what would happen and change nothing")
	fmt.Println(flags.Parse([]string{"-h"}))
	// Output:
	// Usage of payouts run:
	//   -dry-run
	//     	say what would happen and change nothing
	//   -week MONDAY
	//     	the MONDAY of the week
	// flag: help requested
}
