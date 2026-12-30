package settings

import (
	"fmt"
	"strings"
	"testing"
)

func ExampleWithEnv() {
	fmt.Println(WithEnv(map[string]string{"DISPATCH_OFFER_COURIERS": "5"}))
	fmt.Println(WithEnv(map[string]string{"DISPATCH_OFFER_COURIERS": "-3"}))
	_, err := WithEnv(map[string]string{
		"DISPATCH_OFFER_COURIERS": "many", "DISPATCH_OFFER_TTL": "60",
	})
	fmt.Println(strings.ReplaceAll(err.Error(), "; ", ";\n  "))
	// Output:
	// {127.0.0.1:8080 5 45s} <nil>
	// {127.0.0.1:8080 -3 45s} <nil>
	// env: parse error on field "OfferCouriers" of type "int": strconv.ParseInt: parsing "many": invalid syntax;
	//   parse error on field "OfferTTL" of type "time.Duration": unable to parse duration: time: missing unit in duration "60"
}

func TestKoanfLaterLayersWin(t *testing.T) {
	file := []byte(`{"offer_couriers": 4, "offer_ttl": "30s", "adr": "a typo"}`)
	got, err := WithKoanf(file, []string{"DISPATCH_OFFER_TTL=60s"})
	if fmt.Sprint(got, err) != "{ 4 1m0s} <nil>" {
		t.Error(got, err)
	}
	if _, err := WithKoanf(file, []string{"DISPATCH_OFFER_TTL=60"}); err == nil {
		t.Error("no error for a duration without a unit")
	}
}

// TestViperForgetsAddr shows the trap: ADDR is set in the environment, it is
// not in the file, and Unmarshal leaves it empty without an error.
func TestViperForgetsAddr(t *testing.T) {
	t.Setenv("DISPATCH_OFFER_TTL", "60s")
	t.Setenv("DISPATCH_ADDR", ":9000")
	got, err := WithViper(`{"offer_couriers": 4, "offer_ttl": "30s"}`)
	if fmt.Sprintf("%+v %v", got, err) != "{Addr: OfferCouriers:4 OfferTTL:1m0s} <nil>" {
		t.Errorf("%+v %v", got, err)
	}
}
