package main

import (
	"context"
	"net/http"
	"strings"
	"syscall"

	"github.com/jackc/pgx/v5"
)

// killer ends the process before or after a request or a statement. It sits below
// the workflow, which therefore knows nothing about it.
type killer string

func (k killer) at(moment string) {
	when, what, ok := strings.Cut(string(k), " ")
	if ok && strings.HasPrefix(moment, when) && strings.Contains(moment, what) {
		syscall.Kill(syscall.Getpid(), syscall.SIGKILL)
		select {}
	}
}

func (k killer) RoundTrip(r *http.Request) (*http.Response, error) {
	k.at("before " + r.URL.Path)
	res, err := http.DefaultTransport.RoundTrip(r)
	k.at("after " + r.URL.Path)
	return res, err
}

type statement struct{}

func (k killer) TraceQueryStart(ctx context.Context, _ *pgx.Conn, q pgx.TraceQueryStartData) context.Context {
	k.at("before " + q.SQL)
	return context.WithValue(ctx, statement{}, q.SQL)
}

func (k killer) TraceQueryEnd(ctx context.Context, _ *pgx.Conn, _ pgx.TraceQueryEndData) {
	k.at("after " + ctx.Value(statement{}).(string))
}
