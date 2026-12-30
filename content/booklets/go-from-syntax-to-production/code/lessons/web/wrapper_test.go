package web

import (
	"fmt"
	"net/http"
	"net/http/httptest"
)

// blind remembers a status for the log and gets two things wrong.
type blind struct {
	http.ResponseWriter
	status int
}

func (w *blind) WriteHeader(status int) {
	w.status = status
	w.ResponseWriter.WriteHeader(status)
}

// seeing can be unwrapped.
type seeing struct{ blind }

func (w *seeing) Unwrap() http.ResponseWriter { return w.ResponseWriter }

func Example_wrapper() {
	handler := func(w http.ResponseWriter) error {
		fmt.Fprint(w, "on its way")
		return http.NewResponseController(w).Flush()
	}

	bad := &blind{ResponseWriter: httptest.NewRecorder()}
	fmt.Println(handler(bad), bad.status)

	good := &seeing{blind{ResponseWriter: httptest.NewRecorder(), status: http.StatusOK}}
	fmt.Println(handler(good), good.status)
	// Output:
	// feature not supported 0
	// <nil> 200
}
