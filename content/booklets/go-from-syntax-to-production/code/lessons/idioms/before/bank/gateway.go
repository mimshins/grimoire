// Package bank is the first version of the bank client, as it came to review.
// It compiles, its tests were green, and package before says what is wrong
// with it.
package bank

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json/v2"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"sync"
	"time"
)

// PaymentGateway is an abstraction over the bank.
type PaymentGateway interface {
	CreatePayment(ctx context.Context, p *Payment) error
	CreatePaymentAsync(ctx context.Context, p *Payment) <-chan error
	GetPayment(ctx context.Context, id string) (*Payment, error)
	CancelPayment(ctx context.Context, id string) error
	GetBalance(ctx context.Context) (*string, error)
	Ping(ctx context.Context) error
}

type paymentGatewayImpl struct {
	baseURL   string
	token     string
	tries     int
	backoff   BackoffStrategy
	logBodies bool
	logger    *slog.Logger
	breaker   *Breaker
	client    *http.Client
}

var _ PaymentGateway = (*paymentGatewayImpl)(nil)

// NewPaymentGateway returns a PaymentGateway.
func NewPaymentGateway(
	baseURL, token string,
	timeout time.Duration,
	tries int,
	pause time.Duration,
	jitter, sandbox, logBodies bool,
	logger *slog.Logger,
) PaymentGateway {
	if sandbox {
		baseURL += "/sandbox"
	}
	return &paymentGatewayImpl{
		baseURL:   baseURL,
		token:     token,
		tries:     tries,
		backoff:   NewExponentialBackoffStrategy(pause, jitter),
		logBodies: logBodies,
		logger:    logger,
		breaker:   NewBreaker(5, time.Minute),
		client:    &http.Client{Timeout: timeout},
	}
}

var (
	instance PaymentGateway
	once     sync.Once
)

// GetInstance returns the one PaymentGateway of the process.
func GetInstance() PaymentGateway {
	once.Do(func() {
		instance = NewPaymentGateway(os.Getenv("BANK_URL"), os.Getenv("BANK_TOKEN"),
			10*time.Second, 3, 200*time.Millisecond, true, true, true, slog.Default())
	})
	return instance
}

// CreatePayment sends p to the bank.
func (g *paymentGatewayImpl) CreatePayment(ctx context.Context, p *Payment) error {
	return g.breaker.Do(func() error {
		var err error
		for try := range g.tries {
			err = g.do(ctx, http.MethodPost, "/payments", p)
			if err == nil {
				return nil
			}
			time.Sleep(g.backoff.NextDelay(try))
		}
		return fmt.Errorf("create payment: %w", err)
	})
}

// CreatePaymentAsync sends p in the background.
func (g *paymentGatewayImpl) CreatePaymentAsync(
	ctx context.Context, p *Payment,
) <-chan error {
	result := make(chan error)
	go func() { result <- g.CreatePayment(ctx, p) }()
	return result
}

// GetPayment returns the payment with an id.
func (g *paymentGatewayImpl) GetPayment(
	ctx context.Context, id string,
) (*Payment, error) {
	var p Payment
	return &p, g.do(ctx, http.MethodGet, "/payments/"+id, &p)
}

// CancelPayment takes back a payment that wasn't executed yet.
func (g *paymentGatewayImpl) CancelPayment(ctx context.Context, id string) error {
	return g.do(ctx, http.MethodDelete, "/payments/"+id, nil)
}

// GetBalance returns the balance of our account.
func (g *paymentGatewayImpl) GetBalance(ctx context.Context) (*string, error) {
	var balance string
	return &balance, g.do(ctx, http.MethodGet, "/balance", &balance)
}

// Ping checks whether the bank answers.
func (g *paymentGatewayImpl) Ping(ctx context.Context) error {
	return g.do(ctx, http.MethodGet, "/ping", nil)
}

func (g *paymentGatewayImpl) do(
	ctx context.Context, method, path string, v any,
) error {
	body, err := json.Marshal(v)
	if err != nil {
		return err
	}
	if g.logBodies {
		g.logger.InfoContext(ctx, "bank request", "body", string(body))
	}
	req, err := http.NewRequestWithContext(ctx, method, g.baseURL+path,
		bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+g.token)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Idempotency-Key", rand.Text())
	resp, err := g.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return fmt.Errorf("bank says %s", resp.Status)
	}
	if method == http.MethodGet && v != nil {
		return json.UnmarshalRead(resp.Body, v)
	}
	return nil
}
