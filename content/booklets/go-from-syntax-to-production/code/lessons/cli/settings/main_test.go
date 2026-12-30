package main

import (
	"os"
	"testing"
	"testing/fstest"
)

func Example_run() {
	home := fstest.MapFS{"settings.json": {Data: []byte(`{"url":"http://dispatch.internal","timeout":"10s"}`)}}
	env := map[string]string{"DISPATCH_TIMEOUT": "2s"}
	_ = run(nil, func(k string) string { return env[k] }, home, os.Stdout)
	_ = run([]string{"--timeout", "1m"}, func(k string) string { return env[k] }, home, os.Stdout)
	// Output:
	// SETTING  VALUE                     FROM
	// timeout  2s                        DISPATCH_TIMEOUT
	// url      http://dispatch.internal  file
	// SETTING  VALUE                     FROM
	// timeout  1m0s                      --timeout
	// url      http://dispatch.internal  file
}

func TestBadSettings(t *testing.T) {
	home := fstest.MapFS{"settings.json": {Data: []byte(`{"timeout":"10","ulr":"x"}`)}}
	err := run(nil, func(string) string { return "" }, home, os.Stdout)
	const want = "timeout from file: \"10\": parse error\nfile: there is no setting \"ulr\""
	if err == nil || err.Error() != want {
		t.Errorf("got  %v\nwant %s", err, want)
	}
}
