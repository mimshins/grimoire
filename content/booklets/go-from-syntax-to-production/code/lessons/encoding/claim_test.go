package encoding

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"strings"
	"testing"

	jsonv1 "encoding/json"
)

func Example_amout() {
	body := strings.NewReader(
		`{"courier_id": 212, "amout": 1850, "reason": "inner tube"}`)

	c, err := readClaim(body)
	fmt.Printf("%+v %v\n", c, err)
	// Output:
	// {Courier:212 Cents:0 Reason:inner tube} <nil>
}

func Example_unknown() {
	body := strings.NewReader(
		`{"courier_id": 212, "amout": 1850, "reason": "inner tube"}`)

	var c claim
	err := json.UnmarshalRead(body, &c, json.RejectUnknownMembers(true))
	say(err)
	// Output:
	// json: cannot unmarshal JSON string into Go encoding.claim: unknown object member name "amout"
}

func Example_validate() {
	_, err := parseClaim(strings.NewReader(`{"courier_id": 212}`))
	fmt.Println(err)
	// Output:
	// claim: amount is 0, want 1 to 10000
	// reason is empty
}

func Example_twoAmounts() {
	body := []byte(`{"courier_id": 212, "amount": 1850, "Amount": 185000}`)

	var v1, v2 claim
	fmt.Println(jsonv1.Unmarshal(body, &v1), v1.Cents)
	fmt.Println(json.Unmarshal(body, &v2), v2.Cents)
	// Output:
	// <nil> 185000
	// <nil> 1850
}

func Example_duplicate() {
	body := []byte(`{"courier_id": 212, "amount": 1850, "courier_id": 213}`)

	var c claim
	fmt.Println(jsonv1.Unmarshal(body, &c), c.Courier)
	fmt.Println(json.Unmarshal(body, &c))
	// Output:
	// <nil> 213
	// jsontext: duplicate object member name "courier_id"
}

func Example_explain() {
	for _, body := range []string{
		`{"courier_id": 212, "amout": 1850}`,
		`{"courier_id": 212, "amount": "18.50"}`,
		`{"courier_id": 212, "amount": 18.50}`,
		`{"courier_id": 212, "courier_id": 213}`,
		`{"courier_id": 212, "amount": 1850`,
		`{"courier_id": 212} {"courier_id": 213}`,
		"{\"reason\": \"K\xc3\"}",
	} {
		_, err := parseClaim(strings.NewReader(body))
		fmt.Println(explain(err))
	}
	// Output:
	// /amout is not a field we know
	// /amount has the wrong type or value
	// /amount has the wrong type or value
	// /courier_id appears twice
	// not valid JSON near byte 34
	// not valid JSON near byte 20
	// not valid JSON near byte 13
}

func Example_halfFilled() {
	body := []byte(`{"courier_id": 212, "amount": 1850, "reason": oops}`)

	var v1, v2 claim
	_ = jsonv1.Unmarshal(body, &v1)
	_ = json.Unmarshal(body, &v2)
	fmt.Printf("%+v\n%+v\n", v1, v2)
	// Output:
	// {Courier:0 Cents:0 Reason:}
	// {Courier:212 Cents:1850 Reason:}
}

func Example_trailing() {
	const body = `{"courier_id": 212} {"courier_id": 213}`

	var c claim
	fmt.Println(jsonv1.NewDecoder(strings.NewReader(body)).Decode(&c), c.Courier)
	fmt.Println(json.UnmarshalRead(strings.NewReader(body), &c))
	// Output:
	// <nil> 212
	// jsontext: invalid character '{' after top-level value after offset 20
}

func Example_script() {
	note := "</script>"

	v1, _ := jsonv1.Marshal(note)
	v2, _ := json.Marshal(note)
	safe, _ := json.Marshal(note, jsontext.EscapeForHTML(true))
	fmt.Printf("%s\n%s\n%s\n", v1, v2, safe)
	// Output:
	// "\u003c/script\u003e"
	// "</script>"
	// "\u003c/script\u003e"
}

func Example_edit() {
	for _, body := range []string{`{}`, `{"tip": null}`, `{"tip": 0}`, `{"tip": 700}`} {
		o := order{ID: 1048211, Courier: 212, Cents: 500, Note: "ring twice"}
		err := o.edit([]byte(body))
		fmt.Println(body, o.Cents, o.Note, err)
	}
	// Output:
	// {} 500 ring twice <nil>
	// {"tip": null} 0 ring twice <nil>
	// {"tip": 0} 0 ring twice <nil>
	// {"tip": 700} 700 ring twice <nil>
}

func TestEditRefuses(t *testing.T) {
	for _, body := range []string{
		`{"tip": 0, "courier": 213}`,
		`null`,
		`{"tip": -1}`,
	} {
		o := order{ID: 1048211, Courier: 212, Cents: 500}
		if err := o.edit([]byte(body)); err == nil || o.Cents != 500 {
			t.Errorf("edit %s: %v, tip %d, want an error and 500", body, err, o.Cents)
		}
	}
}

func Example_missingNullZero() {
	for _, body := range []string{`{}`, `{"tip": null}`, `{"tip": 0}`} {
		var plain struct {
			Tip int64 `json:"tip"`
		}
		var pointer struct {
			Tip *int64 `json:"tip"`
		}
		_ = json.Unmarshal([]byte(body), &plain)
		_ = json.Unmarshal([]byte(body), &pointer)
		fmt.Println(body, plain.Tip, pointer.Tip == nil)
	}
	// Output:
	// {} 0 true
	// {"tip": null} 0 true
	// {"tip": 0} 0 false
}

func TestDeepAndLong(t *testing.T) {
	for depth, ok := range map[int]bool{10_000: true, 10_001: false} {
		body := strings.Repeat("[", depth) + strings.Repeat("]", depth)
		var v any
		if err := json.Unmarshal([]byte(body), &v); (err == nil) != ok {
			t.Errorf("depth %d: error %.60v, want ok %v", depth, err, ok)
		}
	}
	var many []claim
	body := "[" + strings.TrimSuffix(strings.Repeat("{},", 1_000_000/3), ",") + "]"
	if err := json.Unmarshal([]byte(body), &many); err != nil || len(many) != 333_333 {
		t.Errorf("%d claims, %v", len(many), err)
	}
}
