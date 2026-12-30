package encoding

import (
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	jsonv1 "encoding/json"
)

type kitchenOrder struct {
	ID      int64          `json:"id"`
	Courier int64          `json:"courier_id,omitzero"` // was omitempty
	Items   []string       `json:"items"`
	Prices  map[string]int `json:"prices"`
}

func TestKitchenOrderKeepsItsBytes(t *testing.T) {
	const golden = `{"id":1048211,"items":null,"prices":{"kunefe":850,"pide":1500}}`

	o := kitchenOrder{ID: 1048211, Prices: map[string]int{"pide": 1500, "kunefe": 850}}
	for name, opts := range map[string]json.Options{
		"like v1":     jsonv1.DefaultOptionsV1(),
		"like v2 now": writing,
	} {
		got, err := json.Marshal(o, opts)
		if err != nil || string(got) != golden {
			t.Errorf("%s:\n got %s, %v\nwant %s", name, got, err, golden)
		}
	}
}

func TestReadingHalfway(t *testing.T) {
	for body, ok := range map[string]bool{
		`{"id": 1048211, "courier_id": null}`: true,
		`{"id": 1048211, "id": 1048212}`:      false,
		"{\"items\": [\"K\xc3\"]}":            false,
	} {
		o := kitchenOrder{Courier: 212}
		if err := json.Unmarshal([]byte(body), &o, reading); (err == nil) != ok {
			t.Errorf("%s: %v", body, err)
		}
		if ok && o.Courier != 212 {
			t.Error("null is not read as in v1")
		}
	}
	var o kitchenOrder
	if err := json.Unmarshal([]byte(`{"ID": 1048211}`), &o, readingNext); err != nil || o.ID != 0 {
		t.Errorf("ID was matched: %d, %v", o.ID, err)
	}
}

func Example_decode() {
	report := func(t reflect.Type, err error) {
		fmt.Println("would change:", t, err)
	}
	for _, body := range []string{`{"courier_id": 212}`, `{"Courier_ID": 212}`} {
		o, err := decode[kitchenOrder]([]byte(body), report)
		fmt.Println(o.Courier, err)
	}
	// Output:
	// 212 <nil>
	// would change: encoding.kitchenOrder <nil>
	// 212 <nil>
}

// rated is a courier with an average, which is NaN before the first rating.
type rated struct {
	Name   string  `json:"name"`
	Rating float64 `json:"rating"`
}

// ask calls a handler that writes 10,000 couriers, of whom the last can't be
// written.
func ask(write func(io.Writer, any) error) (status int, body string) {
	all := make([]rated, 10_000)
	for i := range all {
		all[i] = rated{"Joost", 4.5}
	}
	all[len(all)-1] = rated{"Aya", math.NaN()}

	srv := httptest.NewUnstartedServer(http.HandlerFunc(
		func(w http.ResponseWriter, _ *http.Request) {
			if err := write(w, all); err != nil {
				http.Error(w, "internal error", http.StatusInternalServerError)
			}
		}))
	srv.Config.ErrorLog = log.New(io.Discard, "", 0)
	srv.Start()
	defer srv.Close()

	resp, err := http.Get(srv.URL)
	if err != nil {
		return 0, err.Error()
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(resp.Body)
	if err != nil {
		return 0, err.Error()
	}
	return resp.StatusCode, string(data)
}

func Example_cutOffAnswer() {
	status, body := ask(func(w io.Writer, v any) error {
		return jsonv1.NewEncoder(w).Encode(v)
	})
	fmt.Print(status, " ", body)

	status, body = ask(func(w io.Writer, v any) error {
		return json.MarshalWrite(w, v, jsonv1.DefaultOptionsV1())
	})
	fmt.Print(status, " ...", body[len(body)-43:])

	status, body = ask(func(w io.Writer, v any) error {
		data, err := json.Marshal(v, jsonv1.DefaultOptionsV1())
		if err != nil {
			return err
		}
		_, err = w.Write(data)
		return err
	})
	fmt.Print(status, " ", body)
	// Output:
	// 500 internal error
	// 200 ...{"name":"Joost","rating":4.5internal error
	// 500 internal error
}

func TestEmptyBody(t *testing.T) {
	var o kitchenOrder
	if err := jsonv1.NewDecoder(strings.NewReader("")).Decode(&o); err != io.EOF {
		t.Errorf("Decode: %v", err)
	}
	err := json.UnmarshalRead(strings.NewReader(""), &o, jsonv1.DefaultOptionsV1())
	if err == nil || errors.Is(err, io.EOF) {
		t.Errorf("UnmarshalRead: %v", err)
	}
}

// oldBasket and newBasket have a method that calls json itself.
type oldBasket struct{ Items []string }

func (b oldBasket) MarshalJSON() ([]byte, error) { return jsonv1.Marshal(b.Items) }

type newBasket struct{ Items []string }

func (b newBasket) MarshalJSON() ([]byte, error) { return json.Marshal(b.Items) }

func TestOptionsStopAtMarshalJSON(t *testing.T) {
	got, err := json.Marshal(newBasket{}, jsonv1.DefaultOptionsV1())
	if string(got) != "[]" || err != nil {
		t.Errorf("v2 inside, v1 options outside: %s, %v", got, err)
	}
	got, err = json.Marshal(oldBasket{})
	if string(got) != "null" || err != nil {
		t.Errorf("v1 inside, v2 outside: %s, %v", got, err)
	}
}
