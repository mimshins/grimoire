// Command modproxy packs a module version into a directory that the go command
// accepts as a module proxy, so that you can publish without an audience. With
// -http it serves that directory instead.
package main

import (
	"flag"
	"fmt"
	"net/http"
	"os"
	"time"
)

func main() {
	proxy := flag.String("proxy", "proxy", "`directory` of the proxy")
	dir := flag.String("dir", ".", "root `directory` of the module")
	addr := flag.String("http", "", "serve the proxy at this `address`")
	flag.Usage = func() {
		fmt.Fprintln(flag.CommandLine.Output(),
			"usage: modproxy [-proxy dir] [-dir dir] version\n"+
				"       modproxy [-proxy dir] -http address")
		flag.PrintDefaults()
	}
	flag.Parse()
	if *addr != "" && flag.NArg() == 0 {
		fmt.Fprintln(os.Stderr, "modproxy:", serve(*addr, *proxy))
		os.Exit(1)
	}
	if *addr != "" || flag.NArg() != 1 {
		flag.Usage()
		os.Exit(2)
	}
	m, err := publish(*proxy, *dir, flag.Arg(0), time.Now())
	if err != nil {
		fmt.Fprintln(os.Stderr, "modproxy:", err)
		os.Exit(1)
	}
	fmt.Println("published", m)
}

// serve runs until it fails. Everything a proxy can say is a file, so the file
// server of net/http is all it takes.
func serve(addr, proxy string) error {
	server := &http.Server{
		Addr:              addr,
		Handler:           http.FileServer(http.Dir(proxy)),
		ReadHeaderTimeout: 5 * time.Second,
	}
	return server.ListenAndServe()
}
