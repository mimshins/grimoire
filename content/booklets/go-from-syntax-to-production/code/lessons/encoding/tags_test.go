package encoding

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"testing"
	"time"
)

type shift struct {
	ID      int64     `json:"id"`
	Courier string    `json:"courier"`
	Started time.Time `json:"started_at"`
	Ended   time.Time `json:"ended_at,omitzero"`
	Notes   []string  `json:"notes,omitempty"`
	pay     int64     // unexported, so JSON never sees it
}

func Example_shift() {
	s := shift{
		ID:      5012,
		Courier: "Wim",
		Started: time.Date(2027, 1, 12, 17, 40, 0, 0, time.UTC),
		pay:     9000,
	}
	data, err := json.Marshal(s, jsontext.WithIndent("  "))
	if err != nil {
		say(err)
	}
	fmt.Println(string(data))
	// Output:
	// {
	//   "id": 5012,
	//   "courier": "Wim",
	//   "started_at": "2027-01-12T17:40:00Z"
	// }
}

type both[T any] struct {
	Zero  T `json:"omitzero,omitzero"`
	Empty T `json:"omitempty,omitempty"`
}

func Example_omit() {
	show(both[int]{})
	show(both[bool]{})
	show(both[string]{})
	show(both[time.Time]{})
	show(both[[]string]{})
	show(both[[]string]{[]string{}, []string{}})
	show(both[*string]{new(""), new("")})
	// Output:
	// {"omitempty":0}
	// {"omitempty":false}
	// {}
	// {"omitempty":"0001-01-01T00:00:00Z"}
	// {}
	// {"omitzero":[]}
	// {"omitzero":""}
}

func Example_omitemptyStruct() {
	type pause struct {
		Minutes int `json:"minutes,omitzero"`
	}
	show(struct {
		Pause pause `json:"pause,omitempty"`
	}{})
	show(struct {
		Pause pause `json:"pause"`
	}{})
	// Output:
	// {}
	// {"pause":{}}
}

func Example_case() {
	var till struct {
		Order int64 `json:"order_id,case:ignore"`
	}
	for _, body := range []string{`{"OrderID": 1}`, `{"order-id": 2}`, `{"ORDER_ID": 3}`} {
		if err := json.Unmarshal([]byte(body), &till); err != nil {
			say(err)
		}
		fmt.Print(till.Order, " ")
	}
	// Output:
	// 1 2 3
}

type audit struct {
	By string    `json:"by"`
	At time.Time `json:"at"`
}

type tillOrder struct {
	ID    int64          `json:"id"`
	Audit audit          `json:",embed"`
	Rest  jsontext.Value `json:",embed"`
}

func Example_embed() {
	body := `{"id":7,"by":"Selma","at":"2027-01-12T18:05:00Z","table":4,"vip":true}`

	var o tillOrder
	if err := json.Unmarshal([]byte(body), &o); err != nil {
		say(err)
	}
	fmt.Println(o.Audit.By, string(o.Rest))
	show(o)
	// Output:
	// Selma {"table":4,"vip":true}
	// {"id":7,"by":"Selma","at":"2027-01-12T18:05:00Z","table":4,"vip":true}
}

func Example_badTag() {
	type wrong struct {
		//lint:ignore SA5008 the mistake is the point
		Tip int64 `json:"tip,omitEmpty"`
	}
	type typo struct {
		//lint:ignore SA5008 the mistake is the point
		Tip int64 `json:"tip,omitzreo"`
	}
	show(wrong{})
	show(typo{})
	// Output:
	// json: cannot marshal from Go encoding.wrong: Go struct field Tip has invalid appearance of `omitEmpty` tag option; specify `omitempty` instead
	// {"tip":0}
}

func TestFormatIsGone(t *testing.T) {
	type old struct {
		Day time.Time `json:"day,format:DateOnly"`
	}
	if _, err := json.Marshal(old{}); err == nil {
		t.Error("the format option works again")
	}
}
