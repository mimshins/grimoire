// Package closure passes options as functions.
package closure

import (
	"log/slog"
	"time"
)

type settings struct {
	timeout time.Duration
	tries   int
	logger  *slog.Logger
}

// Option changes how a Client works.
type Option func(*settings)

// WithTimeout limits each try. The default is 3s.
func WithTimeout(d time.Duration) Option {
	return func(s *settings) { s.timeout = d }
}

// WithTries limits how often a payment is sent. The default is 3.
func WithTries(n int) Option {
	return func(s *settings) { s.tries = n }
}

// WithLogger logs every retry. The default is silence.
func WithLogger(l *slog.Logger) Option {
	return func(s *settings) { s.logger = l }
}

// Client would send payments.
type Client struct {
	baseURL, token string
	settings       settings
}

// New returns a Client.
func New(baseURL, token string, opts ...Option) *Client {
	s := settings{
		timeout: 3 * time.Second,
		tries:   3,
		logger:  slog.New(slog.DiscardHandler),
	}
	for _, opt := range opts {
		opt(&s)
	}
	return &Client{baseURL: baseURL, token: token, settings: s}
}
