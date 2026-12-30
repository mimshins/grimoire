package firsttry

import "fmt"

func Example() {
	env := map[string]string{"DISPATCH_OFFER_TTL": "90s"}
	getenv := func(name string) string { return env[name] }

	var s Settings
	err := Load(&s, getenv)
	fmt.Println(s.OfferCouriers, s.OfferTTL, err)
	// Output: 3 45s <nil>
}
