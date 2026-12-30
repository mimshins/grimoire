package cli

import (
	"os"
	"time"
)

// offerTTL reads a setting too late, where it is needed, and drops the error.
func offerTTL() time.Duration {
	ttl, _ := time.ParseDuration(os.Getenv("DISPATCH_OFFER_TTL"))
	return ttl
}
