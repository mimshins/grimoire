package types

import (
	"fmt"
	"net/http"
	"net/http/httptest"
)

// statusWriter remembers which status a handler sent.
type statusWriter struct {
	http.ResponseWriter
	status int
}

func (w *statusWriter) WriteHeader(status int) {
	w.status = status
	w.ResponseWriter.WriteHeader(status)
}

func Example_wrapperHidesFlusher() {
	var w http.ResponseWriter = httptest.NewRecorder()
	_, before := w.(http.Flusher)

	w = &statusWriter{ResponseWriter: w, status: http.StatusOK}
	_, after := w.(http.Flusher)
	fmt.Println(before, after)
	// Output: true false
}

func Example_statusWithoutWriteHeader() {
	w := &statusWriter{ResponseWriter: httptest.NewRecorder(), status: http.StatusOK}
	fmt.Fprint(w, "8 minutes")
	fmt.Println(w.status)
	// Output: 200
}

type unwrappingWriter struct{ *statusWriter }

func (w unwrappingWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

func Example_unwrap() {
	w := &statusWriter{ResponseWriter: httptest.NewRecorder(), status: http.StatusOK}
	fmt.Println(http.NewResponseController(w).Flush())
	fmt.Println(http.NewResponseController(unwrappingWriter{w}).Flush())
	// Output:
	// feature not supported
	// <nil>
}

func Example_assertion() {
	defer func() { fmt.Println(recover()) }()
	var id any = 212

	n, ok := id.(int)
	fmt.Println(n, ok)

	name, ok := id.(string)
	fmt.Printf("%q %t\n", name, ok)

	fmt.Println(id.(string))
	// Output:
	// 212 true
	// "" false
	// interface conversion: interface {} is int, not string
}
