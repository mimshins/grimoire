package web

import (
	"context"
	"math/rand/v2"
	"net/http"
	"slices"
	"strconv"
	"time"
)

// Retrier repeats requests that failed, when repeating them is safe.
type Retrier struct {
	Client *http.Client
	Tries  int // at least 1
	// Pause is the longest first pause, doubled for each later one. It must be
	// above 0.
	Pause time.Duration
}

// maxWait is the longest that a server may make us wait for the next try.
const maxWait = 30 * time.Second

// Do sends req up to Tries times, as long as its context allows. If the server
// asks for a longer pause than maxWait, Do returns that answer. The caller
// closes the body of the response.
func (r Retrier) Do(req *http.Request) (*http.Response, error) {
	for try := 1; ; try++ {
		resp, err := r.Client.Do(req)
		if try >= r.Tries || !repeatable(req) || !temporary(resp, err) {
			return resp, err
		}
		pause := rand.N(r.Pause << min(try-1, 6))
		if resp != nil {
			wait := retryAfter(resp)
			if wait > maxWait {
				return resp, nil // the caller decides, not a stranger
			}
			pause = max(pause, wait)
			resp.Body.Close()
		}
		if err := sleep(req.Context(), pause); err != nil {
			return nil, err
		}
		if req.GetBody != nil {
			if req.Body, err = req.GetBody(); err != nil {
				return nil, err
			}
		}
	}
}

// repeatable reports whether sending req twice does the same as sending it once,
// and whether we still have its body.
func repeatable(req *http.Request) bool {
	if req.Body != nil && req.Body != http.NoBody && req.GetBody == nil {
		return false
	}
	return req.Header.Get("Idempotency-Key") != "" || slices.Contains([]string{
		http.MethodGet, http.MethodHead, http.MethodOptions, http.MethodPut, http.MethodDelete,
	}, req.Method)
}

// temporary reports whether another try could end differently.
func temporary(resp *http.Response, err error) bool {
	if err != nil {
		return true
	}
	switch resp.StatusCode {
	case http.StatusTooManyRequests, http.StatusBadGateway,
		http.StatusServiceUnavailable, http.StatusGatewayTimeout:
		return true
	}
	return false
}

func retryAfter(resp *http.Response) time.Duration {
	value := resp.Header.Get("Retry-After")
	if seconds, err := strconv.Atoi(value); err == nil {
		return time.Duration(seconds) * time.Second
	}
	if at, err := http.ParseTime(value); err == nil {
		return time.Until(at)
	}
	return 0
}

func sleep(ctx context.Context, d time.Duration) error {
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}
