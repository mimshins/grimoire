package main

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestIDsAreDecimal(t *testing.T) {
	var sent []string
	server := httptest.NewTestServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		sent = append(sent, r.URL.Path+" "+string(body))
		_, _ = io.WriteString(w, `{}`)
	}))
	run := func(args string) int {
		sent = nil
		return run(t.Context(), strings.Fields(args), io.Discard, io.Discard,
			func(name string) string {
				if name == "DISPATCH_URL" {
					return "http://dispatch.test"
				}
				return ""
			}, server.Client())
	}
	for args, want := range map[string]string{
		"shifts start --courier 0404": `/shifts {"courier_id":404}`,
		"shifts end --shift 010":      "/shifts/10/end ",
		"orders show --order 0100":    "/orders/100 ",
		"offers accept --offer 011":   "/offers/11/accept ",
	} {
		if code := run(args); code != exitOK || strings.Join(sent, ";") != want {
			t.Errorf("%s: exit %d, sent %q, want %q", args, code, sent, want)
		}
	}
	for _, bad := range []string{"0x1A", "0o17", "1_000", "-5", "0"} {
		if code := run("shifts start --courier " + bad); code != exitUsage || len(sent) != 0 {
			t.Errorf("--courier %s: exit %d, sent %q", bad, code, sent)
		}
	}
}

func TestHelpGoesToStdout(t *testing.T) {
	for args, want := range map[string]struct {
		code           int
		stdout, stderr string
	}{
		"--help":                {exitOK, "usage: dispatchctl", ""},
		"-h":                    {exitOK, "usage: dispatchctl", ""},
		"help":                  {exitOK, "usage: dispatchctl", ""},
		"shifts --help":         {exitOK, "usage: dispatchctl", ""},
		"shifts end --help":     {exitOK, "shift ID", ""},
		"":                      {exitUsage, "", "usage: dispatchctl"},
		"shifts":                {exitUsage, "", "usage: dispatchctl"},
		"shifts end --shfit 1":  {exitUsage, "", "not defined"},
		"shifts end --shift no": {exitUsage, "", "decimal"},
	} {
		var stdout, stderr strings.Builder
		code := run(t.Context(), strings.Fields(args), &stdout, &stderr,
			func(string) string { return "" }, http.DefaultClient)
		if code != want.code ||
			(want.stdout == "") != (stdout.Len() == 0) || !strings.Contains(stdout.String(), want.stdout) ||
			(want.stderr == "") != (stderr.Len() == 0) || !strings.Contains(stderr.String(), want.stderr) {
			t.Errorf("%q: exit %d, stdout %q, stderr %q", args, code, &stdout, &stderr)
		}
	}
}

func TestVersionAndUserAgent(t *testing.T) {
	var agent string
	server := httptest.NewTestServer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		agent = r.UserAgent()
		_, _ = io.WriteString(w, `{}`)
	}))
	env := func(name string) string {
		if name == "DISPATCH_URL" {
			return "http://dispatch.test"
		}
		return ""
	}

	var stdout, stderr strings.Builder
	code := run(t.Context(), []string{"version"}, &stdout, &stderr, env, server.Client())
	if code != exitOK || !strings.HasPrefix(stdout.String(), "dispatchctl ") || agent != "" {
		t.Errorf("version: exit %d, %q, request by %q", code, &stdout, agent)
	}
	run(t.Context(), []string{"session", "end"}, &stdout, &stderr, env, server.Client())
	if !strings.HasPrefix(agent, "dispatchctl/") {
		t.Errorf("User-Agent = %q", agent)
	}
}
