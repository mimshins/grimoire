// Package before runs the first version of the bank client, to show what the
// review found.
package before

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"time"

	"example.com/lessons/idioms/before/bank"
	"example.com/lessons/idioms/before/payday"
	"example.com/lessons/idioms/fakebank"
)

func gateway(url string, sandbox bool) bank.PaymentGateway {
	return bank.NewPaymentGateway(url, "t", time.Second, 3, time.Millisecond,
		true, sandbox, false, slog.New(slog.DiscardHandler))
}

func Example_newKeys() {
	b := &fakebank.Bank{LoseAnswers: 2}
	server := httptest.NewServer(b)
	defer server.Close()

	p := bank.NewPayment().SetTo("courier 212").SetAmount("171.36 EUR")
	err := gateway(server.URL, false).CreatePayment(context.Background(), p)
	fmt.Println(err)
	for _, line := range b.Booked() {
		fmt.Println(line)
	}
	// Output:
	// <nil>
	// 171.36 EUR to courier 212
	// 171.36 EUR to courier 212
	// 171.36 EUR to courier 212
}

func Example_locked() {
	d := payday.Payday{
		Unpaid: func(context.Context, string) ([]*bank.Payment, error) {
			return nil, nil
		},
	}
	fmt.Println(d.Send(context.Background(), "2026-12-28"))
	fmt.Println(d.Send(context.Background(), "2026-12-28"))
	// Output:
	// <nil>
	// week 2026-12-28 is being sent already
}

func Example_nestedRetries() {
	b := &fakebank.Bank{Status: http.StatusServiceUnavailable}
	server := httptest.NewServer(b)
	defer server.Close()
	d := payday.Payday{
		Gateway: gateway(server.URL, false),
		Logger:  slog.New(slog.DiscardHandler),
		Unpaid: func(context.Context, string) ([]*bank.Payment, error) {
			return []*bank.Payment{bank.NewPayment().SetTo("courier 212")}, nil
		},
	}
	err := d.Send(context.Background(), "2026-12-28")
	fmt.Println(err)
	fmt.Println(b.Requests(), "requests")
	// Output:
	// pay courier 212: create payment: bank says 503 Service Unavailable
	// 9 requests
}

func Example_sandbox() {
	b := &fakebank.Bank{}
	mux := http.NewServeMux()
	mux.Handle("/payments", b)
	mux.HandleFunc("/sandbox/payments", func(http.ResponseWriter, *http.Request) {})
	server := httptest.NewServer(mux)
	defer server.Close()

	err := gateway(server.URL, true).CreatePayment(context.Background(),
		bank.NewPayment().SetTo("courier 212").SetAmount("171.36 EUR"))
	fmt.Println(err, b.Booked())
	// Output:
	// <nil> []
}
