// Command register knows the names of the couriers, and takes 6 ms to say one.
package main

import (
	"encoding/json/v2"
	"log"
	"net/http"
	"strconv"
	"time"

	"example.com/lessons/profiling"
)

func main() {
	all := profiling.Couriers()
	mux := http.NewServeMux()
	mux.HandleFunc("GET /couriers", func(w http.ResponseWriter, r *http.Request) {
		answer(w, all)
	})
	mux.HandleFunc("GET /couriers/{id}", func(w http.ResponseWriter, r *http.Request) {
		id, err := strconv.Atoi(r.PathValue("id"))
		if err != nil || id < all[0].ID || id > all[len(all)-1].ID {
			http.Error(w, "no such courier", http.StatusNotFound)
			return
		}
		answer(w, all[id-all[0].ID])
	})
	log.Fatal(http.ListenAndServe("localhost:8128", mux))
}

func answer(w http.ResponseWriter, v any) {
	time.Sleep(6 * time.Millisecond) // its database, and the way there and back
	w.Header().Set("Content-Type", "application/json")
	if err := json.MarshalWrite(w, v); err != nil {
		log.Print("answering: ", err)
	}
}
