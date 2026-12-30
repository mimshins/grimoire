package main

import (
	"context"
	"errors"
	"io"
	"net/http"
	"regexp"
	"strings"
	"testing"
	"time"
)

func TestRequestsInFlightAreAnswered(t *testing.T) {
	const addr = "localhost:8112"
	ctx, stop := context.WithCancelCause(t.Context())
	defer stop(nil)

	var log strings.Builder // read after run has returned
	ended := make(chan error, 1)
	go func() { ended <- run(ctx, &log, addr) }()

	time.AfterFunc(time.Second, func() { stop(errors.New("test is over")) })
	var resp *http.Response
	var err error
	for range 50 { // until the server listens
		resp, err = http.Post("http://"+addr+"/orders/1047312/delivered", "", nil)
		if err == nil {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if string(body) != "thanks\n" || err != nil {
		t.Errorf("got %q, %v", body, err)
	}
	if err := <-ended; err != nil {
		t.Error(err)
	}
	got := regexp.MustCompile(`(?m)^\S+ `).ReplaceAllString(log.String(), "")
	for _, want := range []string{
		"1047312 arrived\nstopping: test is over\n1047312 stored\n",
		"all requests are answered\n",
	} {
		if !strings.Contains(got, want) {
			t.Errorf("log is\n%swant in it\n%s", got, want)
		}
	}
}
