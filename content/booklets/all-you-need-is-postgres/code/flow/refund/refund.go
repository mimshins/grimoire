// Package refund takes one dish off an order and returns the money (chapter 12).
package refund

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"time"

	"delivery/flow"

	"github.com/jackc/pgx/v5"
)

// Kind is the workflow's name in the table workflows.
const Kind = "refund_dish"

// Dish is one line of an order, and the input of the workflow.
type Dish struct {
	OrderID int64  `json:"order_id"`
	LineNo  int16  `json:"line_no"`
	Amount  string `json:"amount"`
}

// Outside is what the workflow needs from other companies.
type Outside struct {
	URL    string        // of the payment provider, the kitchen, and the mail
	Client *http.Client  // with a timeout
	Settle time.Duration // from the refund to the receipt
}

// Flow returns the workflow.
func (o Outside) Flow() flow.Flow {
	return flow.Flow{Kind: Kind, Version: 1, Run: o.run}
}

func (o Outside) run(ctx context.Context, r *flow.Run) error {
	var dish Dish
	if err := r.Input(&dish); err != nil {
		return err
	}

	_, err := flow.Step(ctx, r, "strike the dish",
		func(ctx context.Context, key string) (string, error) {
			return o.post(ctx, "/kitchen/strike", key, dish)
		})
	if err != nil {
		return err
	}
	r.Undo("put the dish back", func(ctx context.Context, key string) error {
		_, err := o.post(ctx, "/kitchen/restore", key, dish)
		return err
	})

	refundID, err := flow.Step(ctx, r, "return the money",
		func(ctx context.Context, key string) (string, error) {
			return o.post(ctx, "/refunds", key, dish)
		})
	if err != nil {
		return err
	}
	r.NoWayBack()

	_, err = flow.StepTx(ctx, r, "book the refund",
		func(ctx context.Context, tx pgx.Tx) (paymentID int64, err error) {
			err = tx.QueryRow(ctx, `
				INSERT INTO payments (order_id, kind, status, amount, created_at)
				VALUES ($1, 'refund', 'succeeded', $2, now())
				RETURNING id`, dish.OrderID, dish.Amount).Scan(&paymentID)
			return paymentID, err
		})
	if err != nil {
		return err
	}

	if err := flow.Sleep(ctx, r, "wait for the bank", o.Settle); err != nil {
		return err
	}
	_, err = flow.Step(ctx, r, "send the receipt",
		func(ctx context.Context, key string) (string, error) {
			return o.post(ctx, "/mail", key, map[string]string{"refund": refundID})
		})
	return err
}

// post returns the id that the other side gives to what it did. Only 402 is a
// refusal. After any other failure we do not know what happened over there.
func (o Outside) post(ctx context.Context, path, key string, body any) (string, error) {
	raw, err := json.Marshal(body)
	if err != nil {
		return "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, o.URL+path, bytes.NewReader(raw))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Idempotency-Key", key)
	res, err := o.Client.Do(req)
	if err != nil {
		return "", err
	}
	defer res.Body.Close()
	text, err := io.ReadAll(io.LimitReader(res.Body, 1<<10))
	switch {
	case err != nil:
		return "", err
	case res.StatusCode == http.StatusPaymentRequired:
		return "", flow.Refuse(string(text))
	case res.StatusCode != http.StatusOK:
		return "", fmt.Errorf("%s answered %s: %s", path, res.Status, text)
	}
	return string(text), nil
}

// Request starts the workflow for one line of an order, in the transaction of the
// request that asks for it. One line is refunded at most once.
func (o Outside) Request(ctx context.Context, tx pgx.Tx, orderID int64, lineNo int16) (id string, err error) {
	dish := Dish{OrderID: orderID, LineNo: lineNo}
	err = tx.QueryRow(ctx, `
		SELECT (quantity * unit_price)::text FROM order_items
		WHERE order_id = $1 AND line_no = $2`, orderID, lineNo).Scan(&dish.Amount)
	if err != nil {
		return "", fmt.Errorf("find line %d of order %d: %w", lineNo, orderID, err)
	}
	id = fmt.Sprintf("refund-%d-%d", orderID, lineNo)
	return id, o.Flow().Start(ctx, tx, id, dish)
}
