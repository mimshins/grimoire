package patterns

import (
	"context"
	"errors"
	"net/http"
)

// Status returns the status for the answer to r after err.
func Status(r *http.Request, err error) int {
	switch {
	case err == nil:
		return http.StatusOK
	case errors.Is(err, context.Canceled) &&
		errors.Is(r.Context().Err(), context.Canceled):
		return 499 // the customer left: only our log will see this
	case errors.Is(err, context.DeadlineExceeded):
		return http.StatusGatewayTimeout
	}
	return http.StatusInternalServerError
}
