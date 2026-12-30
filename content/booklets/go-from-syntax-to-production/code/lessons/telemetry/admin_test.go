package telemetry

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// Nothing in this package registers a route on the default mux.
func Example_defaultMux() {
	for _, path := range []string{"/debug/pprof/heap", "/debug/vars"} {
		r := httptest.NewRequest("GET", path, nil)
		_, pattern := http.DefaultServeMux.Handler(r)
		fmt.Println(pattern)
	}
	// Output:
	// GET /debug/pprof/
	// GET /debug/vars
}

func TestAdmin(t *testing.T) {
	for path, want := range map[string]int{
		"/debug/pprof/heap":          http.StatusOK,
		"/debug/pprof/goroutineleak": http.StatusOK,
		"/debug/vars":                http.StatusOK,
		"/debug/pprof/cmdline":       http.StatusNotFound, // it prints the flags
	} {
		w := httptest.NewRecorder()
		Admin().ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != want {
			t.Errorf("GET %s = %d, want %d", path, w.Code, want)
		}
		if path == "/debug/vars" && !strings.Contains(w.Body.String(), `"cmdline": [`) {
			t.Error("expvar no longer publishes the command line")
		}
	}
}
