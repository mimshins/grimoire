//go:build broken

package main

import (
	"context"
	"fmt"
)

type texter interface {
	Text(ctx context.Context, phone, message string) error
}

type client struct{}

func (c *client) Text(phone, message string) error { return nil }

var _ texter = (*client)(nil)

type position struct{ Lat, Lng float64 }

func (p *position) String() string { return fmt.Sprint(p.Lat, p.Lng) }

var _ fmt.Stringer = position{}

func main() {}
