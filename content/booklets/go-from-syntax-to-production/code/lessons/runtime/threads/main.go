//go:build unix

// Command threads counts operating system threads while goroutines wait, first
// for the network and then inside a system call.
package main

import (
	"fmt"
	"log"
	"net"
	"runtime"
	"runtime/metrics"
	"syscall"
	"time"
)

func main() {
	report("at the start")
	conns, err := waitForNetwork(1000)
	if err != nil {
		log.Fatal(err)
	}
	report("1000 wait for the network")
	if err := waitInKernel(100); err != nil {
		log.Fatal(err)
	}
	report("100 more wait in a system call")
	runtime.KeepAlive(conns) // a lost connection is closed by the collector
}

func report(when string) {
	time.Sleep(200 * time.Millisecond) // everybody has arrived
	s := []metrics.Sample{{Name: "/sched/threads/total:threads"}}
	metrics.Read(s)
	fmt.Printf("%-31s %4d goroutines, %3d threads\n",
		when, runtime.NumGoroutine(), s[0].Value.Uint64())
}

// waitForNetwork starts n goroutines that read from connections on which
// nobody writes, and returns the silent ends.
func waitForNetwork(n int) ([]net.Conn, error) {
	l, err := net.Listen("tcp", "localhost:0")
	if err != nil {
		return nil, fmt.Errorf("listening: %w", err)
	}
	silent := make([]net.Conn, n)
	for i := range silent {
		if silent[i], err = net.Dial("tcp", l.Addr().String()); err != nil {
			return nil, fmt.Errorf("dialing: %w", err)
		}
		conn, err := l.Accept()
		if err != nil {
			return nil, fmt.Errorf("accepting: %w", err)
		}
		go conn.Read(make([]byte, 1))
	}
	return silent, nil
}

// waitInKernel starts n goroutines that read from a pipe the poller doesn't
// know, as from a slow disk.
func waitInKernel(n int) error {
	var pipe [2]int
	if err := syscall.Pipe(pipe[:]); err != nil {
		return fmt.Errorf("making a pipe: %w", err)
	}
	for range n {
		go syscall.Read(pipe[0], make([]byte, 1))
	}
	return nil
}
