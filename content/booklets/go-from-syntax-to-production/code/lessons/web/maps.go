package web

import (
	"context"
	"encoding/json/v2"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"time"
)

// NewClient returns a client for a service that we call often. Each try may
// take as long as timeout, from the first byte to the last.
func NewClient(timeout time.Duration) *http.Client {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.MaxIdleConnsPerHost = 20
	transport.MaxConnsPerHost = 50
	return &http.Client{Transport: transport, Timeout: timeout}
}

// Maps asks the map service how long a ride takes.
type Maps struct {
	BaseURL string
	Client  *http.Client
}

// maxAnswer is far more than the map service has ever sent.
const maxAnswer = 1 << 20

// Minutes returns the length of a ride between two addresses.
func (m Maps) Minutes(ctx context.Context, from, to string) (int, error) {
	query := url.Values{"from": {from}, "to": {to}}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet,
		m.BaseURL+"/ride?"+query.Encode(), nil)
	if err != nil {
		return 0, err
	}
	resp, err := m.Client.Do(req)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return 0, fmt.Errorf("map service: %s", resp.Status)
	}
	var answer struct {
		Minutes int `json:"minutes"`
	}
	if err := json.UnmarshalRead(
		io.LimitReader(resp.Body, maxAnswer), &answer,
	); err != nil {
		return 0, fmt.Errorf("map service: %w", err)
	}
	return answer.Minutes, nil
}
