// Package phone talks to couriers' phones over WebSockets: positions come in
// and offers go out on one connection.
package phone

import (
	"context"
	"encoding/json/v2"
	"net/http"
	"strconv"
	"sync"
	"time"

	"github.com/coder/websocket"
	"golang.org/x/sync/errgroup"
)

// Point is where a courier is.
type Point struct {
	Lat float64 `json:"lat"`
	Lng float64 `json:"lng"`
}

// Offer is an order that a courier may accept.
type Offer struct {
	ID    int64 `json:"id"`
	Order int64 `json:"order"`
}

// Phones serves one WebSocket for each courier's phone.
type Phones struct {
	Offers   func(courier int64) <-chan Offer
	Moved    func(ctx context.Context, courier int64, at Point) error
	Stopping context.Context

	open sync.WaitGroup
}

// Wait returns when all phones have hung up. Call it after [http.Server.Shutdown],
// which doesn't know about WebSockets.
func (p *Phones) Wait() { p.open.Wait() }

func (p *Phones) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	courier, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		http.Error(w, "a courier is a number", http.StatusBadRequest)
		return
	}
	p.open.Add(1)
	defer p.open.Done()
	conn, err := websocket.Accept(w, r, nil)
	if err != nil {
		return // Accept has answered already
	}
	defer conn.CloseNow()
	conn.SetReadLimit(1 << 10)

	g, ctx := errgroup.WithContext(context.WithoutCancel(r.Context()))
	g.Go(func() error { return p.listen(ctx, conn, courier) })
	g.Go(func() error { return p.speak(ctx, conn, courier) })
	_ = g.Wait() // a phone that goes away is no news
}

func (p *Phones) listen(ctx context.Context, conn *websocket.Conn, courier int64) error {
	for {
		_, data, err := conn.Read(ctx)
		if err != nil {
			return err
		}
		var at Point
		if err := json.Unmarshal(data, &at); err != nil {
			return conn.Close(websocket.StatusInvalidFramePayloadData, "not a position")
		}
		if err := p.Moved(ctx, courier, at); err != nil {
			return err
		}
	}
}

func (p *Phones) speak(ctx context.Context, conn *websocket.Conn, courier int64) error {
	offers := p.Offers(courier)
	ping := time.NewTicker(20 * time.Second)
	defer ping.Stop()
	within := func(do func(context.Context) error) error {
		ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
		defer cancel()
		return do(ctx)
	}
	for {
		var err error
		select {
		case offer, ok := <-offers:
			if !ok {
				return conn.Close(websocket.StatusGoingAway, "shift ended")
			}
			err = within(func(ctx context.Context) error {
				data, err := json.Marshal(offer)
				if err != nil {
					return err
				}
				return conn.Write(ctx, websocket.MessageText, data)
			})
		case <-ping.C:
			err = within(conn.Ping)
		case <-p.Stopping.Done():
			return conn.Close(websocket.StatusGoingAway, "restarting")
		case <-ctx.Done():
			return ctx.Err()
		}
		if err != nil {
			return err
		}
	}
}
