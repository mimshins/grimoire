//go:build broken

// Command route hands C a struct that points to Go memory. With the argument
// "pin" it does so legally.
package main

/*
typedef struct { const double *legs; int n; } route;

static double length(const route *r) {
	double sum = 0;
	for (int i = 0; i < r->n; i++) sum += r->legs[i];
	return sum;
}
*/
import "C"

import (
	"fmt"
	"os"
	"runtime"
	"unsafe"
)

func main() {
	legs := []float64{300, 1900, 250}
	r := &C.route{legs: (*C.double)(unsafe.Pointer(&legs[0])), n: C.int(len(legs))}

	if len(os.Args) > 1 && os.Args[1] == "pin" {
		var pinner runtime.Pinner
		defer pinner.Unpin()
		pinner.Pin(&legs[0])
	}
	fmt.Println(C.length(r))
}
