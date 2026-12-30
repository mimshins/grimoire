// Package bank sends payments to the bank.
package bank

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"log/slog"
	"math/rand/v2"
	"net/http"
	"time"
)

// The bank has two addresses. The sandbox accepts everything and pays nobody.
const (
	LiveURL    = "https://api.bank.example/v1"
	SandboxURL = "https://sandbox.bank.example/v1"
)

// Config says how to reach the bank. BaseURL and Token are required.
type Config struct {
	BaseURL   string            // LiveURL or SandboxURL
	Token     string            // from the bank
	Timeout   time.Duration     // for each try, 3s if zero
	Tries     int               // 3 if zero
	Pause     time.Duration     // the longest first pause, 200ms if zero
	Logger    *slog.Logger      // silent if nil
	Transport http.RoundTripper // http.DefaultTransport if nil
}

// Client sends payments. It is safe for concurrent use.
type Client struct {
	cfg  Config
	http *http.Client
}

// New returns a client, or says what is missing. It doesn't call the bank.
func New(cfg Config) (*Client, error) {
	switch {
	case cfg.BaseURL == "" || cfg.Token == "":
		return nil, errors.New("bank: BaseURL and Token are required")
	case cfg.Timeout < 0 || cfg.Tries < 0 || cfg.Pause < 0:
		return nil, errors.New("bank: Timeout, Tries, and Pause can't be negative")
	}
	cfg.Timeout = cmp.Or(cfg.Timeout, 3*time.Second)
	cfg.Tries = cmp.Or(cfg.Tries, 3)
	cfg.Pause = cmp.Or(cfg.Pause, 200*time.Millisecond)
	cfg.Logger = cmp.Or(cfg.Logger, slog.New(slog.DiscardHandler))
	return &Client{
		cfg:  cfg,
		http: &http.Client{Timeout: cfg.Timeout, Transport: cfg.Transport},
	}, nil
}

// Payment is one transfer.
type Payment struct {
	Key    string `json:"-"` // the same for every try at this payment
	To     string `json:"to"`
	Amount string `json:"amount"` // as money.Amount writes it, "171.36 EUR"
}

// StatusError is an answer from the bank that isn't a yes.
type StatusError struct{ Code int }

// Refused reports whether the bank turned down this one payment. The next one
// may be fine.
func (e *StatusError) Refused() bool {
	return e.Code == http.StatusBadRequest ||
		e.Code == http.StatusUnprocessableEntity
}

func (e *StatusError) Error() string {
	return fmt.Sprintf("bank says %d %s", e.Code, http.StatusText(e.Code))
}

// Pay sends p, and sends it again while that can help. The bank books each Key
// once, however often it arrives.
func (c *Client) Pay(ctx context.Context, p Payment) error {
	for try := 1; ; try++ {
		start := time.Now()
		err := c.send(ctx, p)
		took := time.Since(start)
		if err == nil {
			return nil
		}
		err = fmt.Errorf("pay %s, try %d: %w", p.Key, try, err)
		if try == c.cfg.Tries || !mayPass(err) {
			return err
		}
		pause := rand.N(c.cfg.Pause << min(try-1, 6))
		end, limited := ctx.Deadline()
		if limited && time.Until(end) <= pause+took {
			return fmt.Errorf("%w (no time for another)", err)
		}
		c.cfg.Logger.WarnContext(ctx, "trying again", "error", err, "pause", pause)
		select {
		case <-ctx.Done():
			return fmt.Errorf("%w, after: %w", ctx.Err(), err)
		case <-time.After(pause):
		}
	}
}

func (c *Client) send(ctx context.Context, p Payment) error {
	body, err := json.Marshal(p)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost,
		c.cfg.BaseURL+"/payments", bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+c.cfg.Token)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Idempotency-Key", p.Key)
	resp, err := c.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		return &StatusError{resp.StatusCode}
	}
	return nil
}

// mayPass reports whether the same request could do better in a moment. A 409
// means that the first request with this key is still being worked on.
func mayPass(err error) bool {
	status, ok := errors.AsType[*StatusError](err)
	if !ok {
		return true // no answer
	}
	switch status.Code {
	case http.StatusConflict, http.StatusTooManyRequests, http.StatusBadGateway,
		http.StatusServiceUnavailable, http.StatusGatewayTimeout:
		return true
	}
	return false
}
