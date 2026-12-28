// Command relay-jobs moves jobs from the main instance to the queue instance.
package main

import (
	"context"
	"flag"
	"log"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"delivery/ops"
	"delivery/pg"
)

func main() {
	kinds := flag.String("kinds", "send_push", "kinds of jobs to move, with commas")
	flag.Parse()
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	main, err := pg.Open(ctx)
	if err != nil {
		log.Fatal(err)
	}
	defer main.Close()
	remote, err := ops.OpenQueue(ctx)
	if err != nil {
		log.Fatal(err)
	}
	defer remote.Close()

	r := ops.Relay{
		From:  main,
		To:    remote,
		Kinds: strings.Split(*kinds, ","),
		Batch: 500,
		Poll:  200 * time.Millisecond,
	}
	r.Run(ctx)
}
