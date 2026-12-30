//go:build broken

package first

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"testing/synctest"
	"time"
)

// ask returns the first courier who accepts, and forgets the others.
func ask(couriers []string, accepts func(string) bool) string {
	accepted := make(chan string)
	for _, name := range couriers {
		go func() {
			if accepts(name) {
				accepted <- name
			}
		}()
	}
	return <-accepted
}

func TestAsk(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		yes := func(string) bool { return true }
		if got := ask([]string{"Aya", "Wim"}, yes); got == "" {
			t.Error("nobody accepted")
		}
	})
}

func slow(w http.ResponseWriter, _ *http.Request) {
	time.Sleep(time.Minute)
	w.WriteHeader(http.StatusNoContent)
}

func TestRealNetwork(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		server := httptest.NewServer(http.HandlerFunc(slow))
		defer server.Close()
		resp, err := server.Client().Get(server.URL)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
	})
}

func TestNoWait(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		closed := false
		time.AfterFunc(45*time.Second, func() { closed = true })
		time.Sleep(46 * time.Second)
		if !closed {
			t.Error("still open")
		}
	})
}
