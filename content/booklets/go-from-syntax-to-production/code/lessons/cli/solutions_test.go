package cli

import (
	"bufio"
	"cmp"
	"errors"
	"flag"
	"fmt"
	"io"
	"maps"
	"slices"
	"strconv"
	"strings"
	"testing"
)

// Exercise 1.
func Example_predict() {
	for _, line := range []string{
		"--dry-run --courier=212",
		"--dry-run=0 --courier 1_000",
		"-- --dry-run",
		"--dry-run - --courier 212",
	} {
		flags := flag.NewFlagSet("x", flag.ContinueOnError)
		dryRun := flags.Bool("dry-run", false, "")
		courier := flags.Int64("courier", 0, "")
		err := flags.Parse(strings.Fields(line))
		fmt.Println(*dryRun, *courier, flags.Args(), err)
	}
	// Output:
	// true 212 [] <nil>
	// false 1000 [] <nil>
	// false 0 [--dry-run] <nil>
	// true 0 [- --courier 212] <nil>
}

// Exercise 4.
type decimalID int64

func (id *decimalID) String() string { return strconv.FormatInt(int64(*id), 10) }

func (id *decimalID) Set(s string) error {
	n, err := strconv.ParseInt(s, 10, 64)
	if err != nil || n <= 0 {
		return errors.New("want a number such as 212")
	}
	*id = decimalID(n)
	return nil
}

func TestDecimalID(t *testing.T) {
	for typed, want := range map[string]decimalID{"0212": 212, "212": 212, "0x1F": 0, "-3": 0, "1_000": 0} {
		flags := flag.NewFlagSet("x", flag.ContinueOnError)
		flags.SetOutput(io.Discard)
		var courier decimalID
		flags.Var(&courier, "courier", "courier `ID`")
		err := flags.Parse([]string{"--courier", typed})
		if courier != want || (err == nil) != (want != 0) {
			t.Errorf("%s: got %d, %v", typed, courier, err)
		}
	}
}

// Exercise 7.
func strays(environ []string, known map[string]bool) error {
	var errs []error
	for _, entry := range environ {
		name, _, _ := strings.Cut(entry, "=")
		if !strings.HasPrefix(name, "DISPATCH_") || known[name] {
			continue
		}
		near := slices.MinFunc(slices.Sorted(maps.Keys(known)), func(a, b string) int {
			return cmp.Compare(shared(b, name), shared(a, name))
		})
		errs = append(errs, fmt.Errorf("%s is not a setting, the closest is %s", name, near))
	}
	return errors.Join(errs...)
}

// shared counts the letters that a and b have in common at both ends.
func shared(a, b string) int {
	short := min(len(a), len(b))
	front := 0
	for front < short && a[front] == b[front] {
		front++
	}
	back := 0
	for back < short-front && a[len(a)-1-back] == b[len(b)-1-back] {
		back++
	}
	return front + back
}

func TestStrays(t *testing.T) {
	known := map[string]bool{"DISPATCH_OFFER_TTL": true, "DISPATCH_OFFER_COURIERS": true, "DISPATCH_TICK": true}
	err := strays([]string{"HOME=/", "DISPATCH_TICK=1s", "DISPATCH_OFER_TTL=60s"}, known)
	const want = "DISPATCH_OFER_TTL is not a setting, the closest is DISPATCH_OFFER_TTL"
	if err == nil || err.Error() != want {
		t.Errorf("got %v", err)
	}
	if err := strays([]string{"DISPATCH_TICK=1s"}, known); err != nil {
		t.Error(err)
	}
}

// Exercise 8.
func confirm(in io.Reader, out io.Writer, terminal, yes bool, question string) error {
	if yes {
		return nil
	}
	if !terminal {
		return errors.New("nobody here to ask, so add --yes")
	}
	fmt.Fprintf(out, "%s Type yes to go on: ", question)
	line, err := bufio.NewReader(in).ReadString('\n')
	if err != nil && err != io.EOF {
		return err
	}
	if strings.TrimSpace(line) != "yes" {
		return errors.New("stopped, nothing was changed")
	}
	return nil
}

func TestConfirm(t *testing.T) {
	for name, tt := range map[string]struct {
		typed         string
		terminal, yes bool
		ok            bool
	}{
		"yes":                 {"yes\n", true, false, true},
		"y is not yes":        {"y\n", true, false, false},
		"enter":               {"\n", true, false, false},
		"ctrl-d":              {"", true, false, false},
		"script":              {"yes\n", false, false, false},
		"script that says so": {"", false, true, true},
	} {
		err := confirm(strings.NewReader(tt.typed), io.Discard, tt.terminal, tt.yes, "Pay 320 couriers?")
		if (err == nil) != tt.ok {
			t.Errorf("%s: %v", name, err)
		}
	}
}
