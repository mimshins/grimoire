package httpx

import (
	"bytes"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"
	"time"

	"example.com/money/v2"
)

func TestBadBodyIsExplainedInOurWords(t *testing.T) {
	var logged bytes.Buffer
	mux := http.NewServeMux()
	router := Router{Mux: mux, Logger: slog.New(slog.NewTextHandler(&logged, nil)), Timeout: time.Second}
	router.Handle("POST /claims", func(error) int { return 0 },
		func(w http.ResponseWriter, r *http.Request) error {
			_, err := Decode[struct {
				Courier int64        `json:"courier_id"`
				Amount  money.Amount `json:"amount"`
				Urgent  bool         `json:"urgent"`
				At      struct {
					Lat float64 `json:"lat"`
				} `json:"at"`
				Note string `json:"note"`
			}](w, r)
			return err
		})

	// What Go calls things, and how the decoder words its complaints.
	leak := regexp.MustCompile(`Go |struct|int64|float64|money\.|httpx|json:|unmarshal`)
	for body, want := range map[string]string{
		`{"courier_id":"212"}`:    "/courier_id must be a whole number",
		`{"courier_id":1e30}`:     "/courier_id must be a whole number",
		`{"amount":38.5}`:         `/amount must be an amount such as \"38.50 EUR\"`,
		`{"amount":"38.50 XXX"}`:  `/amount must be an amount such as \"38.50 EUR\"`,
		`{"urgent":1}`:            "/urgent must be true or false",
		`{"at":{"lat":"north"}}`:  "/at/lat must be a number",
		`{"at":7}`:                "/at must be an object",
		`{"note":{}}`:             "/note must be a string",
		`[1]`:                     "the body must be an object",
		`{"amout":1}`:             "/amout is not a field we know",
		`{"note":"a","note":"b"}`: "/note appears twice",
		`{"note":}`:               "the body is not valid JSON near byte",
		``:                        "the body is empty",
		`{"note":"` + strings.Repeat("a", maxBody) + `"}`: "the body is too large",
	} {
		logged.Reset()
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest("POST", "/claims", strings.NewReader(body)))
		answer := w.Body.String()
		if !strings.Contains(answer, want) || leak.MatchString(answer) {
			t.Errorf("%.30s: answer %s, want %q", body, answer, want)
		}
		if !strings.Contains(logged.String(), "unreadable body") {
			t.Errorf("%.30s: the cause was not logged", body)
		}
	}
}
