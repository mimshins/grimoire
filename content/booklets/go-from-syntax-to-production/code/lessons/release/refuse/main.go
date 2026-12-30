// Command refuse stands in for dispatchd and turns away the dispatchctl of
// October, which cannot say what version it is.
package main

import (
	"encoding/json/v2"
	"io"
	"log"
	"net/http"
	"strings"
	"time"
)

const tooOld = "this dispatchctl is too old, get the new one from " +
	"https://dispatch.example.com/tools"

// refuseOld answers callers that send Go's default User-Agent. Every
// dispatchctl since v1.0.0 sends its own.
func refuseOld(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.UserAgent(), "Go-http-client/") {
			next.ServeHTTP(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadRequest)
		body := map[string]string{"error": tooOld}
		if err := json.MarshalWrite(w, body); err != nil {
			log.Print("answering an old client: ", err)
		}
	})
}

func main() {
	orders := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, `{"id":1039977,"food":"21.50 EUR","tip":"2.00 EUR"}`)
	})
	server := &http.Server{
		Addr:              "127.0.0.1:8114",
		Handler:           refuseOld(orders),
		ReadHeaderTimeout: 5 * time.Second,
	}
	log.Fatal(server.ListenAndServe())
}
