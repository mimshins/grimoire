package main

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestRun(t *testing.T) {
	var got []string
	server := httptest.NewTestServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		got = append(got, r.Method+" "+r.URL.RequestURI()+" "+string(body))
		if r.URL.Path == "/offers/9/accept" {
			w.WriteHeader(http.StatusConflict)
			_, _ = io.WriteString(w, `{"error":"order was taken"}`)
			return
		}
		_, _ = io.WriteString(w, `{"payouts":[{"courier_id":212,"deliveries":1,"tips":"5.00 EUR"}]}`)
	}))

	for name, tt := range map[string]struct {
		args    string
		code    int
		request string
		stdout  string
		stderr  string
	}{
		"dry run reaches the server": {
			args: "payouts run --week 2027-01-11 --dry-run", code: exitOK,
			request: "POST /payouts/2027-01-11?dry_run=true ",
			stdout:  "5.00 EUR", stderr: "nothing was changed",
		},
		"json": {
			args: "payouts show --week 2027-01-04 --json", code: exitOK,
			request: "GET /payouts/2027-01-04 ", stdout: `"courier_id": 212`,
		},
		"server says no": {
			args: "offers accept --offer 9 --courier 212", code: exitFail,
			request: `POST /offers/9/accept {"courier_id":212}`, stderr: "order was taken",
		},
		"missing flag":      {args: "shifts start", code: exitUsage, stderr: "--courier is required"},
		"detached value":    {args: "payouts run --week x --dry-run false", code: exitUsage},
		"unknown command":   {args: "shifts stop", code: exitUsage, stderr: "unknown command"},
		"flag not accepted": {args: "shifts list --dry-run", code: exitUsage},
	} {
		got = nil
		var stdout, stderr strings.Builder
		code := run(t.Context(), strings.Fields(tt.args), &stdout, &stderr,
			func(string) string { return "http://dispatch.test" }, server.Client())
		if code != tt.code {
			t.Errorf("%s: exit %d, want %d; stderr: %s", name, code, tt.code, &stderr)
		}
		if request := strings.Join(got, ";"); request != tt.request {
			t.Errorf("%s: sent %q, want %q", name, request, tt.request)
		}
		if !strings.Contains(stdout.String(), tt.stdout) || !strings.Contains(stderr.String(), tt.stderr) {
			t.Errorf("%s: stdout %q, stderr %q", name, &stdout, &stderr)
		}
	}
}
