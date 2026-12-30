package encoding

import (
	"bytes"
	"encoding/json/jsontext"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestReportsRoundTrip(t *testing.T) {
	at := time.Date(2027, 1, 12, 18, 39, 30, 0, time.UTC)
	want := []report{{212, at, 52.0914, 5.1217}, {207, at, 52.09, 5.12}}
	for _, sent := range [][]report{nil, want} {
		var file bytes.Buffer
		if err := writeReports(&file, slices.Values(sent)); err != nil {
			t.Fatal(err)
		}
		var got []report
		for rep, err := range reports(&file) {
			if err != nil {
				t.Fatal(err)
			}
			got = append(got, rep)
		}
		if !slices.Equal(got, sent) {
			t.Errorf("got %v, want %v", got, sent)
		}
	}
}

func Example_cutOff() {
	file := strings.NewReader(`[{"courier_id":212,"lat":52.0914},{"courier_id":2`)
	for rep, err := range reports(file) {
		fmt.Println(rep.Courier, err)
	}
	// Output:
	// 212 <nil>
	// 2 jsontext: unexpected EOF within "/1" after offset 49
}

func TestReportsErrors(t *testing.T) {
	for _, body := range []string{``, `{}`, `[`, `[{}`, `[{},`, `[1]`} {
		var last error
		for _, err := range reports(strings.NewReader(body)) {
			last = err
		}
		if last == nil {
			t.Errorf("%q was read without an error", body)
		}
	}
}

func Example_events() {
	all, err := events(strings.NewReader(
		`{"order": 1048210, "tip": 500}
		 {"order": 1048211}`))
	fmt.Println(all, err)
	// Output:
	// [{1048210 500} {1048211 0}] <nil>
}

func Example_tokens() {
	dec := jsontext.NewDecoder(strings.NewReader(`{"id":7,"tags":["hot"]}`))
	for {
		tok, err := dec.ReadToken()
		if err != nil {
			fmt.Println(err)
			return
		}
		fmt.Printf("%-6s depth %d  at %q\n", tok, dec.StackDepth(), dec.StackPointer())
	}
	// Output:
	// {      depth 1  at ""
	// id     depth 1  at "/id"
	// 7      depth 1  at "/id"
	// tags   depth 1  at "/tags"
	// [      depth 2  at "/tags"
	// hot    depth 2  at "/tags/0"
	// ]      depth 1  at "/tags"
	// }      depth 0  at ""
	// EOF
}
