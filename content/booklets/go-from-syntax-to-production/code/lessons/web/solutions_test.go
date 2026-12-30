package web

import (
	"bufio"
	"cmp"
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"iter"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"
)

func Example_exercise1() {
	mux := http.NewServeMux()
	mux.Handle("GET /orders/{id}", say("order", "id"))
	mux.Handle("GET /orders/{id}/", say("below order", "id"))
	mux.Handle("GET /", say("everything else"))

	for _, target := range []string{
		"GET /orders/7", "GET /orders/7/tip", "GET /orders/", "GET /orders//7", "POST /orders/7",
	} {
		method, path, _ := strings.Cut(target, " ")
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest(method, path, nil))
		answer, _, _ := strings.Cut(w.Body.String(), "\n")
		fmt.Println(target, w.Code, cmp.Or(w.Header().Get("Location"), answer))
	}
	// Output:
	// GET /orders/7 200 order id="7"
	// GET /orders/7/tip 200 below order id="7"
	// GET /orders/ 200 everything else
	// GET /orders//7 307 /orders/7
	// POST /orders/7 405 Method Not Allowed
}

func TestHeadersAfterWriteHeader(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusCreated)
		w.Header().Set("Content-Type", "application/json")
		json.MarshalWrite(w, map[string]int{"id": 1048211})
	}))
	defer server.Close()
	resp, err := http.Get(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if got := resp.Header.Get("Content-Type"); got != "text/plain; charset=utf-8" {
		t.Errorf("Content-Type %q", got)
	}
}

// photos answers 413 for a photo that is too large.
func photos(limit int64, save func(io.Reader) error) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		err := save(http.MaxBytesReader(w, r.Body, limit))
		if tooLarge, ok := errors.AsType[*http.MaxBytesError](err); ok {
			http.Error(w, fmt.Sprintf("a photo may have %d bytes", tooLarge.Limit),
				http.StatusRequestEntityTooLarge)
			return
		}
		if err != nil {
			http.Error(w, "the photo did not arrive", http.StatusBadRequest)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func TestPhotos(t *testing.T) {
	save := func(r io.Reader) error {
		if _, err := io.Copy(io.Discard, r); err != nil {
			return fmt.Errorf("save photo: %w", err)
		}
		return nil
	}
	for size, want := range map[int]int{4: 204, 5: 413} {
		w := httptest.NewRecorder()
		r := httptest.NewRequest("POST", "/photos", strings.NewReader(strings.Repeat("x", size)))
		photos(4, save)(w, r)
		if w.Code != want {
			t.Errorf("%d bytes: status %d, want %d", size, w.Code, want)
		}
	}
}

// totalMeters adds up the length of rides, one URL each.
func totalMeters(ctx context.Context, client *http.Client, urls []string) (int, error) {
	total := 0
	for _, url := range urls {
		meters, err := meters(ctx, client, url)
		if err != nil {
			return 0, fmt.Errorf("ride %s: %w", url, err)
		}
		total += meters
	}
	return total, nil
}

func meters(ctx context.Context, client *http.Client, url string) (int, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return 0, err
	}
	resp, err := client.Do(req)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return 0, errors.New(resp.Status)
	}
	var ride struct {
		Meters int `json:"meters"`
	}
	err = json.UnmarshalRead(io.LimitReader(resp.Body, maxAnswer), &ride)
	return ride.Meters, err
}

func TestTotalMeters(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/broken" {
			http.Error(w, `{"meters":0}`, http.StatusInternalServerError)
			return
		}
		fmt.Fprint(w, `{"meters":1900}`)
	}))
	defer server.Close()
	client := NewClient(time.Second)
	got, err := totalMeters(t.Context(), client, []string{server.URL + "/a", server.URL + "/b"})
	if got != 3800 || err != nil {
		t.Errorf("total %d, %v", got, err)
	}
	if _, err := totalMeters(t.Context(), client, []string{server.URL + "/broken"}); err == nil {
		t.Error("a 500 counted as zero meters")
	}
}

// Event is one server-sent event.
type Event struct {
	ID, Name, Data string
}

// Events reads an event stream. The last pair has an error, unless the stream
// ended cleanly.
func Events(r io.Reader) iter.Seq2[Event, error] {
	return func(yield func(Event, error) bool) {
		var id, name string
		var data []string
		lines := bufio.NewScanner(r)
		for lines.Scan() {
			if lines.Text() == "" {
				event := Event{id, cmp.Or(name, "message"), strings.Join(data, "\n")}
				if data != nil && !yield(event, nil) {
					return
				}
				name, data = "", nil
				continue
			}
			field, value, _ := strings.Cut(lines.Text(), ":")
			value = strings.TrimPrefix(value, " ")
			switch field {
			case "id":
				id = value
			case "event":
				name = value
			case "data":
				data = append(data, value)
			}
		}
		if err := lines.Err(); err != nil {
			yield(Event{}, err)
		}
	}
}

func TestEvents(t *testing.T) {
	const raw = "retry: 2000\n\n" +
		"id: 61\nevent: position\ndata: {\"lat\":52}\n\n" +
		": ping\n\n" +
		"data: two\ndata:lines\n\n" +
		"data: cut off"
	var got []Event
	for event, err := range Events(strings.NewReader(raw)) {
		if err != nil {
			t.Fatal(err)
		}
		got = append(got, event)
	}
	want := []Event{{"61", "position", `{"lat":52}`}, {"61", "message", "two\nlines"}}
	if !slices.Equal(got, want) {
		t.Errorf("got %q, want %q", got, want)
	}
}

// Step is one position of a courier.
type Step struct {
	ID       int64
	Lat, Lng float64
}

// Ride collects the positions of one courier for any number of viewers.
type Ride struct {
	mu    sync.Mutex
	steps []Step
	grown chan struct{} // closed when steps grows, and then replaced
}

func NewRide() *Ride { return &Ride{grown: make(chan struct{})} }

// Add records a step and wakes all viewers. It never waits for one.
func (r *Ride) Add(s Step) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.steps = append(r.steps, s)
	close(r.grown)
	r.grown = make(chan struct{})
}

// After returns the steps after id, and a channel that closes when there are
// more. The caller must not change the steps.
func (r *Ride) After(id int64) ([]Step, <-chan struct{}) {
	r.mu.Lock()
	defer r.mu.Unlock()
	i, found := slices.BinarySearchFunc(r.steps, id,
		func(s Step, id int64) int { return cmp.Compare(s.ID, id) })
	if found {
		i++
	}
	return slices.Clip(r.steps[i:]), r.grown
}

func TestRide(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		ride := NewRide()
		follow := func(pause time.Duration) (seen []int64) {
			var last int64
			for last < 100 {
				steps, more := ride.After(last)
				for _, s := range steps {
					seen = append(seen, s.ID)
					last = s.ID
				}
				time.Sleep(pause)
				if len(steps) == 0 {
					<-more
				}
			}
			return seen
		}
		var wg sync.WaitGroup
		for _, pause := range []time.Duration{0, time.Millisecond, 7 * time.Second} {
			wg.Go(func() {
				seen := follow(pause)
				if len(seen) != 100 || !slices.IsSorted(seen) {
					t.Errorf("a viewer with pause %v saw %v", pause, seen)
				}
			})
		}
		start := time.Now()
		for id := range int64(100) {
			ride.Add(Step{ID: id + 1})
			time.Sleep(time.Second)
		}
		if took := time.Since(start); took != 100*time.Second {
			t.Errorf("the courier waited for a viewer: %v", took)
		}
		wg.Wait()
	})
}
