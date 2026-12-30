package web

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// say returns a handler that answers with its own name and the path values.
func say(name string, values ...string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, name)
		for _, v := range values {
			fmt.Fprintf(w, " %s=%q", v, r.PathValue(v))
		}
	}
}

func ask(h http.Handler, method, target string) string {
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest(method, target, nil))
	return fmt.Sprint(w.Code, " ", strings.TrimSpace(w.Body.String()))
}

func Example_patterns() {
	mux := http.NewServeMux()
	mux.Handle("GET /orders/{id}", say("order", "id"))
	mux.Handle("GET /orders/late", say("late orders"))
	mux.Handle("GET /photos/{path...}", say("photo", "path"))
	mux.Handle("GET /{$}", say("home"))

	fmt.Println(ask(mux, "GET", "/orders/1048211"))
	fmt.Println(ask(mux, "GET", "/orders/late"))
	fmt.Println(ask(mux, "GET", "/photos/2027/01/door.jpg"))
	fmt.Println(ask(mux, "GET", "/nowhere"))
	fmt.Println(ask(mux, "DELETE", "/orders/1048211"))
	// Output:
	// 200 order id="1048211"
	// 200 late orders
	// 200 photo path="2027/01/door.jpg"
	// 404 404 page not found
	// 405 Method Not Allowed
}

func Example_conflict() {
	defer func() {
		_, why, _ := strings.Cut(fmt.Sprint(recover()), "\n")
		fmt.Println(why)
	}()
	mux := http.NewServeMux()
	mux.Handle("GET /orders/{id}/tip", say("tip"))
	mux.Handle("GET /orders/late/{zone}", say("late orders in a zone"))
	// Output:
	// GET /orders/late/{zone} and GET /orders/{id}/tip both match some paths, like "/orders/late/tip".
	// But neither is more specific than the other.
	// GET /orders/late/{zone} matches "/orders/late/zone", but GET /orders/{id}/tip doesn't.
	// GET /orders/{id}/tip matches "/orders/id/tip", but GET /orders/late/{zone} doesn't.
}

func Example_missingReturn() {
	orders := map[string]string{"1048211": "on its way"}
	h := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		status, ok := orders[r.URL.Query().Get("id")]
		if !ok {
			http.Error(w, "no such order", http.StatusNotFound)
		}
		fmt.Fprintf(w, "your order is %s", status)
	})
	fmt.Println(ask(h, "GET", "/?id=7"))
	// Output:
	// 404 no such order
	// your order is
}

func Example_crossOrigin() {
	mux := http.NewServeMux()
	mux.Handle("POST /payouts/{week}", say("paid", "week"))
	h := http.NewCrossOriginProtection().Handler(mux)

	for _, site := range []string{"same-origin", "cross-site", ""} {
		r := httptest.NewRequest("POST", "/payouts/2027-01-04", nil)
		if site != "" {
			r.Header.Set("Sec-Fetch-Site", site)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		fmt.Printf("%-13q %d %s\n", site, w.Code, strings.TrimSpace(w.Body.String()))
	}
	// Output:
	// "same-origin" 200 paid week="2027-01-04"
	// "cross-site"  403 cross-origin request detected from Sec-Fetch-Site header
	// ""            200 paid week="2027-01-04"
}

func TestHeadIsServedByGet(t *testing.T) {
	mux := http.NewServeMux()
	mux.Handle("GET /healthz", say("ok"))
	if got := ask(mux, "HEAD", "/healthz"); !strings.HasPrefix(got, "200") {
		t.Errorf("HEAD = %s", got)
	}
}
