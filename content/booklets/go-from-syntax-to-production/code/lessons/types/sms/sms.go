// Package sms talks to the modem in the cupboard that sends text messages.
package sms

import (
	"context"
	"fmt"
	"io"
)

// Client sends text messages.
type Client struct{ modem io.Writer }

// NewClient returns a Client that writes its commands to modem.
func NewClient(modem io.Writer) *Client { return &Client{modem: modem} }

// Text sends one message to one phone.
func (c *Client) Text(ctx context.Context, phone, message string) error {
	if err := ctx.Err(); err != nil {
		return fmt.Errorf("texting %s: %w", phone, err)
	}
	if _, err := fmt.Fprintf(c.modem, "SEND %s %q\n", phone, message); err != nil {
		return fmt.Errorf("texting %s: %w", phone, err)
	}
	return nil
}

// Balance asks the modem how much credit is left. The answer arrives as a text.
func (c *Client) Balance() error {
	if _, err := io.WriteString(c.modem, "BALANCE\n"); err != nil {
		return fmt.Errorf("asking for the balance: %w", err)
	}
	return nil
}
