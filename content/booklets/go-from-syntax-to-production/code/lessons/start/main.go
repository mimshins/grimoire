// Command start tells a customer how far away the food is.
package main

import (
	"encoding/json/v2"
	"log"
	"net/http"
	"strconv"
)

type ride struct {
	Courier string `json:"courier"`
	Meters  int    `json:"meters"`
	Minutes int    `json:"minutes"`
}

const metersPerMinute = 250 // a courier on a bike, in traffic

var rides = map[int]ride{
	1048211: {Courier: "Wim", Meters: 1900},
}

// minutes rounds up, because early is a nice surprise and late is not.
func minutes(meters int) int {
	return (meters + metersPerMinute - 1) / metersPerMinute
}

func where(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.Atoi(r.PathValue("id"))
	if err != nil {
		http.Error(w, "an order is a number", http.StatusBadRequest)
		return
	}
	found, ok := rides[id]
	if !ok {
		http.Error(w, "no such order", http.StatusNotFound)
		return
	}
	found.Minutes = minutes(found.Meters)
	w.Header().Set("Content-Type", "application/json")
	if err := json.MarshalWrite(w, found); err != nil {
		log.Print("answering: ", err)
	}
}

func main() {
	http.HandleFunc("GET /orders/{id}", where)
	log.Print("listening on localhost:8080")
	log.Fatal(http.ListenAndServe("localhost:8080", nil))
}
