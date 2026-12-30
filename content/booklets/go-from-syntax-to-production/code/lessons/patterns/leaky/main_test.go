package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"runtime/pprof"
	"strings"
	"testing"
	"time"
)

// total returns how many leaked goroutines the profile finds.
func total(t *testing.T) int {
	t.Helper()
	time.Sleep(50 * time.Millisecond) // let the goroutines get stuck
	var b strings.Builder
	if err := pprof.Lookup("goroutineleak").WriteTo(&b, 1); err != nil {
		t.Fatal(err)
	}
	var n int
	_, err := fmt.Sscanf(b.String(), "goroutineleak profile: total %d", &n)
	if err != nil {
		t.Fatal(err)
	}
	return n
}

// alive keeps the servers reachable, or their quiet couriers would count as
// leaked in a later run.
var alive []*httptest.Server

// A goroutine that waits for Joost can be reached, and it holds the channel on
// which the late couriers are stuck. So the profile must not call them leaked.
//
// For first, see blindspot_test.go.
func TestQuietCourierHidesTheLeak(t *testing.T) {
	for _, tt := range []struct {
		quiet []string
		want  int
	}{
		{[]string{"Joost"}, 0},
		{nil, 100},
	} {
		before := total(t)
		server := httptest.NewServer(routes(tt.quiet))
		alive = append(alive, server)
		for range 50 {
			resp, err := http.Post(server.URL+"/v2/offer", "", nil)
			if err != nil {
				t.Fatal(err)
			}
			resp.Body.Close()
		}
		if got := total(t) - before; got != tt.want {
			t.Errorf("quiet %v: %d leaked goroutines, want %d", tt.quiet, got, tt.want)
		}
	}
}
