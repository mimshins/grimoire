package main

import (
	"bytes"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"text/tabwriter"

	"example.com/dispatch/internal/stamp"
)

// Exit codes.
const (
	exitOK    = 0
	exitFail  = 1
	exitUsage = 2
)

const usage = `usage: dispatchctl <command> [flags]

commands:
  shifts list
  shifts start     [--courier ID]  (staff say who)
  shifts end       --shift ID
  orders show      --order ID
  orders offer     --order ID [--dry-run]
  orders delivered --order ID
  offers list      --courier ID
  offers accept    --offer ID
  payouts run      --week MONDAY [--dry-run]
  payouts show     --week MONDAY

  session start    --courier ID    (reads DISPATCH_PIN, prints a token)
  session end
  version

every command but version takes --url (or DISPATCH_URL) and --json, and sends the token in
DISPATCH_TOKEN: the staff token, or a courier's from "session start". Only a
courier can accept, deliver, or end a session.
`

// params holds the flags of all commands. Each command registers its own.
type params struct {
	courier, shift, order, offer int64
	week                         string
	dryRun                       bool
	pin                          string // from the environment, never a flag
}

type command struct {
	flags   []string
	request func(params) (method, path string, body any)
	table   func(w io.Writer, response []byte) error
}

func commands() map[string]command {
	id := func(n int64) string { return strconv.FormatInt(n, 10) }
	dry := func(p params) string {
		if p.dryRun {
			return "?dry_run=true"
		}
		return ""
	}
	// A courier's token says who they are; staff name the courier.
	courier := func(p params) any {
		if p.courier == 0 {
			return nil
		}
		return map[string]int64{"courier_id": p.courier}
	}
	return map[string]command{
		"shifts list": {nil, func(params) (string, string, any) {
			return http.MethodGet, "/shifts", nil
		}, listOf("shifts", shiftTable())},
		"shifts start": {[]string{"courier?"}, func(p params) (string, string, any) {
			return http.MethodPost, "/shifts", courier(p)
		}, one(shiftTable())},
		"shifts end": {[]string{"shift"}, func(p params) (string, string, any) {
			return http.MethodPost, "/shifts/" + id(p.shift) + "/end", nil
		}, one(shiftTable())},
		"orders show": {[]string{"order"}, func(p params) (string, string, any) {
			return http.MethodGet, "/orders/" + id(p.order), nil
		}, one(orderTable())},
		"orders offer": {[]string{"order", "dry-run"}, func(p params) (string, string, any) {
			return http.MethodPost, "/orders/" + id(p.order) + "/offers" + dry(p), nil
		}, listOf("offers", offerTable())},
		"orders delivered": {[]string{"order"}, func(p params) (string, string, any) {
			return http.MethodPost, "/orders/" + id(p.order) + "/delivered", nil
		}, one(orderTable())},
		"offers list": {[]string{"courier"}, func(p params) (string, string, any) {
			return http.MethodGet, "/couriers/" + id(p.courier) + "/offers", nil
		}, listOf("offers", offerTable())},
		"offers accept": {[]string{"offer"}, func(p params) (string, string, any) {
			return http.MethodPost, "/offers/" + id(p.offer) + "/accept", nil
		}, one(orderTable())},
		"payouts run": {[]string{"week", "dry-run"}, func(p params) (string, string, any) {
			return http.MethodPost, "/payouts/" + p.week + dry(p), nil
		}, listOf("payouts", payoutTable())},
		"payouts show": {[]string{"week"}, func(p params) (string, string, any) {
			return http.MethodGet, "/payouts/" + p.week, nil
		}, listOf("payouts", payoutTable())},
		"session start": {[]string{"courier"}, func(p params) (string, string, any) {
			return http.MethodPost, "/sessions", struct {
				Courier int64  `json:"courier_id"`
				PIN     string `json:"pin"`
			}{p.courier, p.pin}
		}, printToken},
		"session end": {nil, func(params) (string, string, any) {
			return http.MethodDelete, "/sessions", nil
		}, nil},
	}
}

// run is the whole program apart from the process around it.
func run(
	ctx context.Context, args []string, stdout, stderr io.Writer,
	getenv func(string) string, client *http.Client,
) int {
	// Help that was asked for is the answer, so it goes to stdout.
	if len(args) > 0 && isHelp(args[0]) || len(args) == 2 && isHelp(args[1]) {
		fmt.Fprint(stdout, usage)
		return exitOK
	}
	if len(args) == 1 && args[0] == "version" {
		fmt.Fprintln(stdout, "dispatchctl", stamp.Version())
		return exitOK
	}
	if len(args) < 2 {
		fmt.Fprint(stderr, usage)
		return exitUsage
	}
	name := args[0] + " " + args[1]
	cmd, ok := commands()[name]
	if !ok {
		fmt.Fprintf(stderr, "dispatchctl: unknown command %q\n%s", name, usage)
		return exitUsage
	}

	var p params
	var asJSON bool
	base := getenv("DISPATCH_URL")
	if base == "" {
		base = "http://127.0.0.1:8080"
	}
	flags := flag.NewFlagSet("dispatchctl "+name, flag.ContinueOnError)
	// The flag package writes help and complaints to one place. Where they
	// belong is known only after parsing.
	var messages strings.Builder
	flags.SetOutput(&messages)
	flags.StringVar(&base, "url", base, "address of dispatchd")
	flags.BoolVar(&asJSON, "json", false, "print the response as JSON")
	register(flags, &p, cmd.flags)
	if err := flags.Parse(args[2:]); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			fmt.Fprint(stdout, messages.String())
			return exitOK
		}
		fmt.Fprint(stderr, messages.String())
		return exitUsage
	}
	if err := required(flags, cmd.flags); err != nil {
		fmt.Fprintf(stderr, "dispatchctl %s: %v\n", name, err)
		return exitUsage
	}

	if name == "session start" {
		if p.pin = getenv("DISPATCH_PIN"); p.pin == "" {
			fmt.Fprintln(stderr, "dispatchctl session start: set DISPATCH_PIN")
			return exitUsage
		}
	}

	method, path, body := cmd.request(p)
	response, err := call(ctx, client,
		method, strings.TrimSuffix(base, "/")+path, getenv("DISPATCH_TOKEN"), body)
	if err == nil && cmd.table != nil {
		err = write(stdout, response, asJSON, cmd.table)
	}
	if err != nil {
		fmt.Fprintf(stderr, "dispatchctl %s: %v\n", name, err)
		return exitFail
	}
	if p.dryRun {
		fmt.Fprintln(stderr, "dry run: nothing was changed")
	}
	return exitOK
}

func register(flags *flag.FlagSet, p *params, names []string) {
	for _, name := range names {
		name = strings.TrimSuffix(name, "?")
		switch name {
		case "courier":
			flags.Func(name, "courier `ID`", decimal(&p.courier))
		case "shift":
			flags.Func(name, "shift `ID`", decimal(&p.shift))
		case "order":
			flags.Func(name, "order `ID`", decimal(&p.order))
		case "offer":
			flags.Func(name, "offer `ID`", decimal(&p.offer))
		case "week":
			flags.StringVar(&p.week, name, "", "the `MONDAY` of the week, 2027-01-04")
		case "dry-run":
			flags.BoolVar(&p.dryRun, name, false, "say what would happen and change nothing")
		}
	}
}

// decimal reads an ID. [flag.Int64] would take 0404 for octal, which is 260.
func decimal(id *int64) func(string) error {
	return func(s string) error {
		n, err := strconv.ParseInt(s, 10, 64)
		if err != nil || n <= 0 {
			return errors.New("want a positive decimal number")
		}
		*id = n
		return nil
	}
}

func isHelp(arg string) bool {
	return arg == "help" || arg == "-h" || arg == "-help" || arg == "--help"
}

// required rejects a command that was not given all of its values (a name that
// ends in "?" is optional), and arguments that are not flags: "--dry-run false" would otherwise mean yes.
func required(flags *flag.FlagSet, names []string) error {
	if flags.NArg() > 0 {
		return fmt.Errorf("unexpected argument %q", flags.Arg(0))
	}
	var given []string
	flags.Visit(func(f *flag.Flag) { given = append(given, f.Name) })
	for _, name := range names {
		if name != "dry-run" && !strings.HasSuffix(name, "?") && !slices.Contains(given, name) {
			return fmt.Errorf("--%s is required", name)
		}
	}
	return nil
}

func call(
	ctx context.Context, client *http.Client, method, url, token string, body any,
) ([]byte, error) {
	var payload io.Reader
	if body != nil {
		data, err := json.Marshal(body)
		if err != nil {
			return nil, err
		}
		payload = bytes.NewReader(data)
	}
	req, err := http.NewRequestWithContext(ctx, method, url, payload)
	if err != nil {
		return nil, err
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	req.Header.Set("User-Agent", stamp.UserAgent("dispatchctl"))
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode >= 300 {
		var problem struct {
			Error string `json:"error"`
		}
		if json.Unmarshal(data, &problem) != nil || problem.Error == "" {
			return nil, errors.New(resp.Status)
		}
		return nil, fmt.Errorf("%s: %s", resp.Status, problem.Error)
	}
	return data, nil
}

// write prints a response as JSON or as a table.
func write(
	w io.Writer, response []byte, asJSON bool, table func(io.Writer, []byte) error,
) error {
	if asJSON {
		value := jsontext.Value(response)
		if err := value.Indent(); err != nil {
			return err
		}
		_, err := fmt.Fprintln(w, string(value))
		return err
	}
	tw := tabwriter.NewWriter(w, 0, 0, 2, ' ', 0)
	if err := table(tw, response); err != nil {
		return err
	}
	return tw.Flush()
}
