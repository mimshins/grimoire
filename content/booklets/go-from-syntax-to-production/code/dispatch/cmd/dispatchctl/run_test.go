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
		got = append(got, strings.TrimSpace(r.Method+" "+r.URL.RequestURI()+" "+string(body)))
		if r.Header.Get("Authorization") != "Bearer tkn" {
			t.Errorf("%s %s: Authorization = %q", r.Method, r.URL, r.Header.Get("Authorization"))
		}
		if r.URL.Path == "/sessions" {
			_, _ = io.WriteString(w, `{"token":"NEWTOKEN"}`)
			return
		}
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
			request: "POST /payouts/2027-01-11?dry_run=true",
			stdout:  "5.00 EUR", stderr: "nothing was changed",
		},
		"json": {
			args: "payouts show --week 2027-01-04 --json", code: exitOK,
			request: "GET /payouts/2027-01-04", stdout: `"courier_id": 212`,
		},
		"server says no": {
			args: "offers accept --offer 9", code: exitFail,
			request: `POST /offers/9/accept`, stderr: "order was taken",
		},
		"sign in": {
			args: "session start --courier 212", code: exitOK,
			request: `POST /sessions {"courier_id":212,"pin":"4815"}`, stdout: "NEWTOKEN\n",
		},
		"sign out":          {args: "session end", code: exitOK, request: "DELETE /sessions"},
		"a courier's shift": {args: "shifts start", code: exitOK, request: "POST /shifts"},
		"missing flag":      {args: "shifts end", code: exitUsage, stderr: "--shift is required"},
		"identity by flag":  {args: "offers accept --offer 9 --courier 212", code: exitUsage},
		"detached value":    {args: "payouts run --week x --dry-run false", code: exitUsage},
		"unknown command":   {args: "shifts stop", code: exitUsage, stderr: "unknown command"},
		"flag not accepted": {args: "shifts list --dry-run", code: exitUsage},
	} {
		got = nil
		var stdout, stderr strings.Builder
		code := run(t.Context(), strings.Fields(tt.args), &stdout, &stderr,
			func(name string) string {
				return map[string]string{
					"DISPATCH_URL": "http://dispatch.test", "DISPATCH_TOKEN": "tkn", "DISPATCH_PIN": "4815",
				}[name]
			}, server.Client())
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
