// Package iface passes options as values of an interface.
package iface

import (
	"fmt"
	"time"
)

type settings struct {
	timeout time.Duration
	tries   int
}

// Option changes how a Client works.
type Option interface{ apply(*settings) }

type tries int

func (n tries) apply(s *settings) { s.tries = int(n) }
func (n tries) String() string    { return fmt.Sprintf("tries=%d", int(n)) }

// WithTries limits how often a payment is sent. The default is 3.
func WithTries(n int) Option { return tries(n) }

type timeout time.Duration

func (d timeout) apply(s *settings) { s.timeout = time.Duration(d) }
func (d timeout) String() string    { return "timeout=" + time.Duration(d).String() }

// WithTimeout limits each try. The default is 3s.
func WithTimeout(d time.Duration) Option { return timeout(d) }

// Client would send payments.
type Client struct {
	baseURL, token string
	settings       settings
}

// New returns a Client.
func New(baseURL, token string, opts ...Option) *Client {
	s := settings{timeout: 3 * time.Second, tries: 3}
	for _, opt := range opts {
		opt.apply(&s)
	}
	return &Client{baseURL: baseURL, token: token, settings: s}
}
