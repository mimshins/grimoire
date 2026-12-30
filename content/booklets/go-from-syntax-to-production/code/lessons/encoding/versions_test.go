package encoding

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"testing"
	"time"

	jsonv1 "encoding/json"
)

type ptrMethod struct{}

func (*ptrMethod) MarshalJSON() ([]byte, error) { return []byte(`"method"`), nil }

type hidden struct{ n int }

// The table of chapter 16: what v1 writes, what v2 writes, and the option that
// makes v2 write what v1 writes.
func TestMarshalDifferences(t *testing.T) {
	type ns = struct {
		N int `json:"n,omitempty"`
	}
	type anyP = struct {
		P any `json:"p,omitempty"`
	}
	type structP = struct {
		P struct{} `json:"p,omitempty"`
	}
	type quoted = struct {
		S string `json:"s,string"`
	}
	for name, tt := range map[string]struct {
		v      any
		v1, v2 string
		opt    json.Options
	}{
		"nil slice":   {[]string(nil), `null`, `[]`, json.FormatNilSliceAsNull(true)},
		"nil bytes":   {[]byte(nil), `null`, `""`, json.FormatNilSliceAsNull(true)},
		"nil map":     {map[string]int(nil), `null`, `{}`, json.FormatNilMapAsNull(true)},
		"omitempty":   {ns{}, `{}`, `{"n":0}`, jsonv1.OmitEmptyWithLegacySemantics(true)},
		"pointer":     {anyP{new("")}, `{"p":""}`, `{}`, jsonv1.OmitEmptyWithLegacySemantics(true)},
		"struct":      {structP{}, `{"p":{}}`, `{}`, jsonv1.OmitEmptyWithLegacySemantics(true)},
		"string":      {quoted{"a"}, `{"s":"\"a\""}`, `error`, jsonv1.StringifyWithLegacySemantics(true)},
		"html":        {"<b>", `"\u003cb\u003e"`, `"<b>"`, jsontext.EscapeForHTML(true)},
		"js":          {"\u2028", `"\u2028"`, "\"\u2028\"", jsontext.EscapeForJS(true)},
		"duration":    {time.Second, `1000000000`, `error`, jsonv1.FormatDurationAsNano(true)},
		"byte array":  {[3]byte{1, 2, 3}, `[1,2,3]`, `"AQID"`, jsonv1.FormatByteArrayAsArray(true)},
		"utf-8":       {"K\xc3", "\"K\ufffd\"", `error`, jsontext.AllowInvalidUTF8(true)},
		"method":      {map[string]ptrMethod{"a": {}}, `{"a":{}}`, `{"a":"method"}`, jsonv1.CallMethodsWithLegacySemantics(true)},
		"no exported": {hidden{1}, `{}`, `error`, jsonv1.ReportErrorsWithLegacySemantics(true)},
	} {
		v1, err := jsonv1.Marshal(tt.v)
		check(t, name+" in v1", string(v1), err, tt.v1)
		v2, err := json.Marshal(tt.v)
		check(t, name+" in v2", string(v2), err, tt.v2)
		again, err := json.Marshal(tt.v, tt.opt)
		check(t, name+" with the option", string(again), err, tt.v1)
	}
}

func TestUnmarshalDifferences(t *testing.T) {
	type tip = struct {
		Tip int `json:"tip"`
	}
	for name, tt := range map[string]struct {
		body   string
		start  func() any // a pointer to the value to read into
		v1, v2 string
		opt    json.Options
	}{
		"case": {`{"TIP":5}`, func() any { return &tip{} }, `&{5}`, `&{0}`,
			json.MatchCaseInsensitiveNames(true)},
		"twice": {`{"tip":5,"tip":7}`, func() any { return &tip{} }, `&{7}`, `error`,
			jsontext.AllowDuplicateNames(true)},
		"utf-8": {"[\"K\xc3\"]", func() any { return &[]string{} }, "&[K\ufffd]", `error`,
			jsontext.AllowInvalidUTF8(true)},
		"null": {`{"tip":null}`, func() any { return &tip{500} }, `&{500}`, `&{0}`,
			jsonv1.MergeWithLegacySemantics(true)},
		"array": {`[1,2,3]`, func() any { return &[2]int{} }, `&[1 2]`, `error`,
			jsonv1.UnmarshalArrayFromAnyLength(true)},
		"slice": {`[{}]`, func() any { return &[]tip{{500}} }, `&[{500}]`, `&[{0}]`,
			jsonv1.MergeWithLegacySemantics(true)},
		"map": {`{"a":{}}`, func() any { return &map[string]tip{"a": {500}} }, `&map[a:{0}]`,
			`&map[a:{500}]`, jsonv1.MergeWithLegacySemantics(true)},
		"time": {`["2027-01-12T8:40:00Z"]`, func() any { return &[]time.Time{} },
			`&[2027-01-12 08:40:00 +0000 UTC]`, `error`, jsonv1.ParseTimeWithLooseRFC3339(true)},
		"base64": {`["AQ\nID"]`, func() any { return &[][]byte{} }, `&[[1 2 3]]`, `error`,
			jsonv1.ParseBytesWithLooseRFC4648(true)},
	} {
		v := tt.start()
		err := jsonv1.Unmarshal([]byte(tt.body), v)
		check(t, name+" in v1", fmt.Sprint(v), err, tt.v1)
		v = tt.start()
		err = json.Unmarshal([]byte(tt.body), v)
		check(t, name+" in v2", fmt.Sprint(v), err, tt.v2)
		v = tt.start()
		err = json.Unmarshal([]byte(tt.body), v, tt.opt)
		check(t, name+" with the option", fmt.Sprint(v), err, tt.v1)
	}
}

// After a mistake v1 leaves the target alone, or fills in what it can. v2 stops
// where it is.
func TestAfterAMistake(t *testing.T) {
	like1 := jsonv1.ReportErrorsWithLegacySemantics(true)
	for body, want := range map[string]struct{ v1, v2 string }{
		`{"courier_id":212,"reason":oops}`: {"{0 0 }", "{212 0 }"},
		`{"amount":"x","courier_id":212}`:  {"{212 0 }", "{0 0 }"},
	} {
		var v1, v2, again claim
		err1 := jsonv1.Unmarshal([]byte(body), &v1)
		err2 := json.Unmarshal([]byte(body), &v2)
		err3 := json.Unmarshal([]byte(body), &again, like1)
		if err1 == nil || err2 == nil || err3 == nil {
			t.Errorf("%s: no error", body)
		}
		if fmt.Sprint(v1) != want.v1 || fmt.Sprint(v2) != want.v2 || again != v1 {
			t.Errorf("%s: v1 %v, v2 %v, with the option %v", body, v1, v2, again)
		}
	}
}

func check(t *testing.T, name, got string, err error, want string) {
	t.Helper()
	if err != nil {
		got = "error"
	}
	if got != want {
		t.Errorf("%s: %s, want %s (%v)", name, got, want, err)
	}
}

func TestMapOrder(t *testing.T) {
	zones := map[string]int{"centre": 1, "east": 2, "north": 3, "south": 4, "west": 5}
	const sorted = `{"centre":1,"east":2,"north":3,"south":4,"west":5}`
	orders := map[string]bool{}
	for range 200 {
		v1, _ := jsonv1.Marshal(zones)
		same, _ := json.Marshal(zones, json.Deterministic(true))
		if string(v1) != sorted || string(same) != sorted {
			t.Fatalf("not sorted: %s %s", v1, same)
		}
		v2, _ := json.Marshal(zones)
		orders[string(v2)] = true
	}
	if len(orders) < 2 {
		t.Error("v2 always writes the same order")
	}
}
