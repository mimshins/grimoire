//go:build broken

// Command trouble gets stuck, crashes, or picks two winners, as you ask.
package main

import (
	"fmt"
	"os"
	"sync"
	"sync/atomic"
	"time"
)

var couriers = []string{"Aya", "Joost", "Wim"}

func main() {
	cases := map[string]func(){
		"send":    send,
		"range":   forgotClose,
		"nil":     nilChannel,
		"select":  twoSilent,
		"wait":    waitForever,
		"panic":   crash,
		"winners": winners,
		"early":   early,
		"hang":    hang,
	}
	if len(os.Args) != 2 || cases[os.Args[1]] == nil {
		fmt.Fprintln(os.Stderr,
			"usage: trouble send|range|nil|select|wait|panic|winners|early|hang")
		os.Exit(2)
	}
	cases[os.Args[1]]()
}

func send() {
	accepted := make(chan string)
	accepted <- "Wim"
	fmt.Println(<-accepted)
}

func forgotClose() {
	answers := make(chan string)
	go func() {
		for _, name := range couriers {
			answers <- name
		}
	}()
	for name := range answers {
		fmt.Println(name)
	}
}

func nilChannel() {
	var accepted chan string
	fmt.Println(<-accepted)
}

func twoSilent() {
	north, south := make(chan string), make(chan string)
	select {
	case <-north:
	case <-south:
	}
}

func waitForever() {
	var asking sync.WaitGroup
	asking.Add(1)
	asking.Wait()
}

func crash() {
	defer func() { fmt.Println("recovered:", recover()) }()
	var answers map[string]bool
	done := make(chan struct{})
	go func() {
		answers["Wim"] = true
		close(done)
	}()
	<-done
}

func early() {
	go fmt.Println("order 1048211 is waiting")
}

func first(couriers []string, ask func(string) bool) string {
	accepted := make(chan string)
	for _, name := range couriers {
		go func() {
			if ask(name) {
				accepted <- name
			}
		}()
	}
	return <-accepted
}

// hang offers one order and goes on living, like a server. Send it a SIGQUIT.
func hang() {
	first(couriers, func(string) bool { return true })
	time.Sleep(time.Hour)
}

func winners() {
	const orders = 100_000
	twice := 0
	for range orders {
		var winner string
		var won atomic.Int32
		start := make(chan struct{})
		var asking sync.WaitGroup
		for _, name := range couriers {
			asking.Go(func() {
				<-start
				if winner == "" {
					winner = name
					won.Add(1)
				}
			})
		}
		close(start)
		asking.Wait()
		if won.Load() > 1 {
			twice++
		}
	}
	fmt.Println(twice, "of", orders, "orders went to more than one courier")
}
