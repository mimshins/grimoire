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
  shifts start     --courier ID
  shifts end       --shift ID
  orders show      --order ID
  orders offer     --order ID [--dry-run]
  orders delivered --order ID --courier ID
  offers list      --courier ID
  offers accept    --offer ID --courier ID
  payouts run      --week MONDAY [--dry-run]
  payouts show     --week MONDAY

every command takes --url (or DISPATCH_URL) and --json
`

// params holds the flags of all commands. Each command registers its own.
type params struct {
	courier, shift, order, offer int64
	week                         string
	dryRun                       bool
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
	courier := func(p params) any { return map[string]int64{"courier_id": p.courier} }
	return map[string]command{
		"shifts list": {nil, func(params) (string, string, any) {
			return http.MethodGet, "/shifts", nil
		}, listOf("shifts", shiftTable())},
		"shifts start": {[]string{"courier"}, func(p params) (string, string, any) {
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
		"orders delivered": {[]string{"order", "courier"}, func(p params) (string, string, any) {
			return http.MethodPost, "/orders/" + id(p.order) + "/delivered", courier(p)
		}, one(orderTable())},
		"offers list": {[]string{"courier"}, func(p params) (string, string, any) {
			return http.MethodGet, "/couriers/" + id(p.courier) + "/offers", nil
		}, listOf("offers", offerTable())},
		"offers accept": {[]string{"offer", "courier"}, func(p params) (string, string, any) {
			return http.MethodPost, "/offers/" + id(p.offer) + "/accept", courier(p)
		}, one(orderTable())},
		"payouts run": {[]string{"week", "dry-run"}, func(p params) (string, string, any) {
			return http.MethodPost, "/payouts/" + p.week + dry(p), nil
		}, listOf("payouts", payoutTable())},
		"payouts show": {[]string{"week"}, func(p params) (string, string, any) {
			return http.MethodGet, "/payouts/" + p.week, nil
		}, listOf("payouts", payoutTable())},
	}
}

// run is the whole program apart from the process around it.
func run(
	ctx context.Context, args []string, stdout, stderr io.Writer,
	getenv func(string) string, client *http.Client,
) int {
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
	flags.SetOutput(stderr)
	flags.StringVar(&base, "url", base, "address of dispatchd")
	flags.BoolVar(&asJSON, "json", false, "print the response as JSON")
	register(flags, &p, cmd.flags)
	if err := flags.Parse(args[2:]); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return exitOK
		}
		return exitUsage
	}
	if err := required(flags, cmd.flags); err != nil {
		fmt.Fprintf(stderr, "dispatchctl %s: %v\n", name, err)
		return exitUsage
	}

	method, path, body := cmd.request(p)
	response, err := call(ctx, client, method, strings.TrimSuffix(base, "/")+path, body)
	if err == nil {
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
		switch name {
		case "courier":
			flags.Int64Var(&p.courier, name, 0, "courier `ID`")
		case "shift":
			flags.Int64Var(&p.shift, name, 0, "shift `ID`")
		case "order":
			flags.Int64Var(&p.order, name, 0, "order `ID`")
		case "offer":
			flags.Int64Var(&p.offer, name, 0, "offer `ID`")
		case "week":
			flags.StringVar(&p.week, name, "", "the `MONDAY` of the week, 2027-01-04")
		case "dry-run":
			flags.BoolVar(&p.dryRun, name, false, "say what would happen and change nothing")
		}
	}
}

// required rejects a command that was not given all of its values, and
// arguments that are not flags: "--dry-run false" would otherwise mean yes.
func required(flags *flag.FlagSet, names []string) error {
	if flags.NArg() > 0 {
		return fmt.Errorf("unexpected argument %q", flags.Arg(0))
	}
	var given []string
	flags.Visit(func(f *flag.Flag) { given = append(given, f.Name) })
	for _, name := range names {
		if name != "dry-run" && !slices.Contains(given, name) {
			return fmt.Errorf("--%s is required", name)
		}
	}
	return nil
}

func call(
	ctx context.Context, client *http.Client, method, url string, body any,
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
