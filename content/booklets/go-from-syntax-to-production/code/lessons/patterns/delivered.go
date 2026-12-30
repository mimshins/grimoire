package patterns

import (
	"context"
	"log"
	"net/http"
	"time"
)

// Delivered returns a handler that stores a delivery, also when the courier's
// connection breaks halfway.
func Delivered(
	store func(ctx context.Context, order string) error,
) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(
			context.WithoutCancel(r.Context()), 5*time.Second)
		defer cancel()

		order := r.PathValue("id")
		if err := store(ctx, order); err != nil {
			log.Printf("storing the delivery of %s: %v", order, err)
			http.Error(w, "please try again", http.StatusInternalServerError)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}
