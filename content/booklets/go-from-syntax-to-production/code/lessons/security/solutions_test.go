package security_test

import (
	"bytes"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json/v2"
	"fmt"
	"io"
	mathrand "math/rand/v2"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"example.com/lessons/security"
)

// Exercise 3, as printed.

func resetCodeBroken(courier int64) string {
	r := mathrand.New(mathrand.NewPCG(uint64(courier), 2027))
	return fmt.Sprintf("%06d", r.IntN(1_000_000))
}

func TestResetCode(t *testing.T) {
	if a, b := resetCodeBroken(212), resetCodeBroken(212); a != b {
		t.Errorf("the broken version is supposed to repeat itself: %s, %s", a, b)
	}
	if a, b := resetCode(), resetCode(); a == b || len(a) < 26 {
		t.Errorf("codes %q and %q", a, b)
	}
}

func resetCode() string { return rand.Text() }

// Exercise 5, as printed.

func readyBroken(key []byte, accept func(order int64) error) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var event struct {
			Ready int64 `json:"ready"`
		}
		if err := json.UnmarshalRead(r.Body, &event); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		body, _ := json.Marshal(event)
		mac := hmac.New(sha256.New, key)
		mac.Write(body)
		if hex.EncodeToString(mac.Sum(nil)) != r.Header.Get("X-Signature") {
			http.Error(w, "bad signature", http.StatusUnauthorized)
			return
		}
		accept(event.Ready)
	}
}

func ready(key []byte, accept func(order int64) error) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 64<<10))
		if err != nil {
			http.Error(w, "cannot read the body", http.StatusBadRequest)
			return
		}
		tag, err := hex.DecodeString(r.Header.Get("X-Signature"))
		if err != nil || !security.Authentic(key, body, tag) {
			http.Error(w, "bad signature", http.StatusUnauthorized)
			return
		}
		var event struct {
			Ready int64 `json:"ready"`
		}
		if err := json.Unmarshal(body, &event); err != nil {
			http.Error(w, "the body is not what we agreed on", http.StatusBadRequest)
			return
		}
		if err := accept(event.Ready); err != nil {
			http.Error(w, "try again later", http.StatusInternalServerError)
		}
	}
}

func TestReady(t *testing.T) {
	key := []byte("a key for this test")
	const body = `{"id":"evt_7", "ready":1048211}`
	const other = `{"ready":1048211, "cancel":true}`
	sign := func(s string) string { return hex.EncodeToString(security.Tag(key, []byte(s))) }
	full := func(int64) error { return fmt.Errorf("disk full") }
	fine := func(int64) error { return nil }

	for _, c := range []struct {
		name            string
		body, signature string
		accept          func(int64) error
		broken, want    int
	}{
		{"genuine", body, sign(body), fine, 401, 200},
		{"extended by a stranger", other, sign(`{"ready":1048211}`), fine, 200, 401},
		{"no signature", body, "", fine, 401, 401},
		{"we could not save it", `{"ready":1048211}`, sign(`{"ready":1048211}`), full, 200, 500},
	} {
		for _, v := range []struct {
			name    string
			handler http.HandlerFunc
			want    int
		}{{"broken", readyBroken(key, c.accept), c.broken}, {"repaired", ready(key, c.accept), c.want}} {
			r := httptest.NewRequest("POST", "/ready", strings.NewReader(c.body))
			r.Header.Set("X-Signature", c.signature)
			w := httptest.NewRecorder()
			v.handler(w, r)
			if w.Code != v.want {
				t.Errorf("%s, %s: %d, want %d", c.name, v.name, w.Code, v.want)
			}
		}
	}

	huge := bytes.Repeat([]byte(" "), 65<<10)
	r := httptest.NewRequest("POST", "/ready", bytes.NewReader(huge))
	r.Header.Set("X-Signature", sign(string(huge)))
	w := httptest.NewRecorder()
	ready(key, fine)(w, r)
	if w.Code != http.StatusBadRequest {
		t.Errorf("huge body: %d", w.Code)
	}
}

// Exercise 6, as printed.

func ourPhotoBroken(raw string) bool {
	u, err := url.Parse(raw)
	return err == nil && strings.HasSuffix(u.Host, "photos.example")
}

func ourPhoto(raw string) bool {
	u, err := url.Parse(raw)
	return err == nil && u.Scheme == "https" && u.User == nil && u.Host == "photos.example"
}

func TestOurPhoto(t *testing.T) {
	for raw, want := range map[string][2]bool{
		"https://photos.example/212.jpg":         {true, true},
		"https://evilphotos.example/212.jpg":     {true, false},
		"http://photos.example/212.jpg":          {true, false},
		"https://photos.example@evil.example/":   {false, false},
		"https://photos.example.evil.example/":   {false, false},
		"https://photos.example:8443/212.jpg":    {false, false},
		"https://evil.example/?u=photos.example": {false, false},
		"https://evil.example/#.photos.example":  {false, false},
		"https://evil.example\\@photos.example/": {false, false},
	} {
		if got := [2]bool{ourPhotoBroken(raw), ourPhoto(raw)}; got != want {
			t.Errorf("%s: %v, want %v", raw, got, want)
		}
	}
}
