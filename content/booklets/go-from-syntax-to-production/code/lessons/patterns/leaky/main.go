// Command leaky is a server that leaks goroutines and has the profiles that
// show them. Its arguments are the couriers who never answer.
package main

import (
	"fmt"
	"log"
	"net/http"
	"net/http/pprof"
	"os"
)

var couriers = []string{"Aya", "Joost", "Wim"}

type answer struct {
	courier string
	yes     bool
}

// first is the function from chapter 8.
func first(couriers []string, ask func(string) answer) string {
	accepted := make(chan string)
	for _, name := range couriers {
		go func() {
			if ask(name).yes {
				accepted <- name
			}
		}()
	}
	return <-accepted
}

// firstAnswer leaks as many goroutines as first, and the profile sees them.
func firstAnswer(couriers []string, ask func(string) answer) string {
	accepted := make(chan answer)
	for _, name := range couriers {
		go func() {
			if a := ask(name); a.yes {
				accepted <- a
			}
		}()
	}
	return (<-accepted).courier
}

// phones has a channel for each courier who hasn't answered yet.
type phones map[string]chan answer

// ask waits for an answer. Couriers without a channel accept at once.
func (p phones) ask(name string) answer {
	reply, ok := p[name]
	if !ok {
		return answer{courier: name, yes: true}
	}
	return <-reply
}

func routes(quiet []string) http.Handler {
	waiting := phones{}
	for _, name := range quiet {
		waiting[name] = make(chan answer)
	}
	mux := http.NewServeMux()
	mux.HandleFunc("POST /v1/offer",
		func(w http.ResponseWriter, r *http.Request) {
			fmt.Fprintln(w, first(couriers, waiting.ask))
		})
	mux.HandleFunc("POST /v2/offer",
		func(w http.ResponseWriter, r *http.Request) {
			fmt.Fprintln(w, firstAnswer(couriers, waiting.ask))
		})
	mux.HandleFunc("GET /debug/pprof/", pprof.Index)
	return mux
}

func main() {
	log.Fatal(http.ListenAndServe("localhost:8110", routes(os.Args[1:])))
}
