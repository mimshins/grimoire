package dispatch

import (
	"context"
	"encoding/json/v2"
	"fmt"
	"net/http"
	"time"
)

type trackUpdate struct {
	Positions []Position
	Delivered bool
}

// writeTimeout is how long one event may wait for room in the kernel's send
// buffer. A client that vanished is found later, by TCP.
const writeTimeout = 10 * time.Second

// stream writes server-sent events until the order is delivered, the client
// leaves, or ctx ends. It polls every poll, and sends a comment when nothing
// has been written for heartbeat, so that proxies keep the connection.
func stream(
	ctx context.Context, w http.ResponseWriter,
	poll, heartbeat time.Duration, after int64,
	fetch func(ctx context.Context, after int64) (trackUpdate, error),
) error {
	out := http.NewResponseController(w)
	send := func(format string, args ...any) error {
		if err := out.SetWriteDeadline(time.Now().Add(writeTimeout)); err != nil {
			return err
		}
		if _, err := fmt.Fprintf(w, format, args...); err != nil {
			return err
		}
		if err := out.Flush(); err != nil {
			return err
		}
		// HTTP/2 resets the stream when a deadline passes, write or no write.
		return out.SetWriteDeadline(time.Time{})
	}

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-store")
	if err := send("retry: 2000\n\n"); err != nil {
		return err
	}
	lastWrite := time.Now()
	ticker := time.NewTicker(poll)
	defer ticker.Stop()
	for {
		update, err := fetch(ctx, after)
		if err != nil {
			return err
		}
		for _, p := range update.Positions {
			data, err := json.Marshal(p)
			if err != nil {
				return err
			}
			if err := send("id: %d\nevent: position\ndata: %s\n\n", p.ID, data); err != nil {
				return err
			}
			after, lastWrite = p.ID, time.Now()
		}
		if update.Delivered {
			return send("event: delivered\ndata: {}\n\n")
		}
		if time.Since(lastWrite) >= heartbeat {
			if err := send(": ping\n\n"); err != nil {
				return err
			}
			lastWrite = time.Now()
		}
		select {
		case <-ctx.Done():
			return nil
		case <-ticker.C:
		}
	}
}
