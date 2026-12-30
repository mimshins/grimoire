package encoding

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"encoding/xml"
	"errors"
	"flag"
	"fmt"
	"strings"
	"testing"
	"time"

	jsonv1 "encoding/json"
)

func Example_zone() {
	var c struct {
		Name string `json:"name"`
		Zone Zone   `json:"zone"`
	}
	for _, body := range []string{
		`{"name": "Aya", "zone": "harbor"}`,
		`{"name": "Aya", "zone": "harbour"}`,
	} {
		if err := json.Unmarshal([]byte(body), &c); err != nil {
			say(err)
			continue
		}
		fmt.Println(c.Name, c.Zone)
	}
	// Output:
	// Aya harbor
	// json: cannot unmarshal JSON string into Go encoding.Zone within "/zone": no zone is called "harbour"
}

// A missing zone and a null never reach UnmarshalText.
func TestZoneGetsPast(t *testing.T) {
	for _, body := range []string{`{}`, `{"zone": null}`} {
		var c struct {
			Zone Zone `json:"zone"`
		}
		if err := json.Unmarshal([]byte(body), &c); err != nil || c.Zone != "" {
			t.Errorf("%s: %q, %v", body, c.Zone, err)
		}
	}
}

func Example_week() {
	w := week{time.Date(2027, 1, 4, 0, 0, 0, 0, time.UTC)}
	show(w)
	show(map[week]int64{w: 31250})

	var back week
	say(json.Unmarshal([]byte(`"2027-01-05"`), &back))
	// Output:
	// "2027-01-04"
	// {"2027-01-04":31250}
	// json: cannot unmarshal JSON string into Go encoding.week: 2027-01-05 is a Tuesday, not a Monday
}

func TestWeekElsewhere(t *testing.T) {
	w := week{time.Date(2027, 1, 4, 0, 0, 0, 0, time.UTC)}
	data, err := xml.Marshal(struct {
		XMLName xml.Name `xml:"payouts"`
		Week    week     `xml:"week,attr"`
	}{Week: w})
	if got := string(data); err != nil || got != `<payouts week="2027-01-04"></payouts>` {
		t.Errorf("xml = %s, %v", got, err)
	}
	var fromFlag week
	flags := flag.NewFlagSet("pay", flag.ContinueOnError)
	flags.TextVar(&fromFlag, "week", week{}, "the Monday")
	if err := flags.Parse([]string{"-week=2027-01-04"}); err != nil || fromFlag != w {
		t.Errorf("flag = %v, %v", fromFlag, err)
	}
}

func Example_position() {
	where := map[string]position{"Wim": {Lat: 52.0914, Lng: 5.1217}}
	show(where)
	say(json.Unmarshal([]byte(`{"Wim":[52.0914, 512.17]}`), &where))
	say(json.Unmarshal([]byte(`{"Wim":[5.1217]}`), &where))
	// Output:
	// {"Wim":[5.1217,52.0914]}
	// json: cannot unmarshal into Go encoding.position within "/Wim": latitude is not on this planet
	// json: cannot unmarshal JSON array into Go [2]float64 within "/Wim": too few array elements
}

// In v1 an array may be too short, and position inherits that.
func TestHalfAPosition(t *testing.T) {
	var p position
	if err := jsonv1.Unmarshal([]byte(`[5.1217]`), &p); err != nil || p != (position{0, 5.1217}) {
		t.Errorf("v1: %v, %v", p, err)
	}
	strict := jsonv1.UnmarshalArrayFromAnyLength(false)
	var pair [2]float64
	dec := jsontext.NewDecoder(strings.NewReader(`[5.1217]`), jsonv1.DefaultOptionsV1())
	if err := json.UnmarshalDecode(dec, &pair, strict); err == nil {
		t.Errorf("a short array is accepted: %v", pair)
	}
	dec = jsontext.NewDecoder(strings.NewReader(`[5.1217, 52]`), jsonv1.DefaultOptionsV1())
	if err := json.UnmarshalDecode(dec, &pair, strict); err != nil || pair[1] != 52 {
		t.Errorf("a full array: %v, %v", pair, err)
	}
}

// gate and door hold the same thing. Only door passes the options on.
type gate struct{ Name string }

func (g *gate) UnmarshalJSON(data []byte) error {
	type plain gate
	return json.Unmarshal(data, (*plain)(g))
}

type door struct{ Name string }

func (d *door) UnmarshalJSONFrom(dec *jsontext.Decoder) error {
	type plain door
	return json.UnmarshalDecode(dec, (*plain)(d))
}

func TestOptionsTravel(t *testing.T) {
	body, strict := []byte(`{"Name": "north", "Nmae": "south"}`), json.RejectUnknownMembers(true)
	if err := json.Unmarshal(body, new(gate), strict); err != nil {
		t.Errorf("UnmarshalJSON saw the option: %v", err)
	}
	if err := json.Unmarshal(body, new(door), strict); !errors.Is(err, json.ErrUnknownName) {
		t.Errorf("UnmarshalJSONFrom did not see the option: %v", err)
	}
}

func Example_duration() {
	type offer struct {
		Order   int64         `json:"order_id"`
		Expires time.Duration `json:"expires_in"`
	}
	o := offer{1041877, 45 * time.Second}

	v1, _ := jsonv1.Marshal(o)
	fmt.Println(string(v1))
	show(o)
	// Output:
	// {"order_id":1041877,"expires_in":45000000000}
	// json: cannot marshal from Go time.Duration within "/expires_in": no default representation
}

func Example_durationText() {
	words := json.WithMarshalers(json.MarshalToFunc(
		func(enc *jsontext.Encoder, d time.Duration) error {
			return enc.WriteToken(jsontext.String(d.String()))
		}))

	limits := map[string]time.Duration{"offer": 45 * time.Second}
	show(limits, words)
	show(limits, jsonv1.FormatDurationAsNano(true))
	// Output:
	// {"offer":"45s"}
	// {"offer":45000000000}
}

func Example_time() {
	utrecht := time.FixedZone("CET", 3600)
	at := time.Date(2027, 1, 12, 19, 40, 0, 0, utrecht)
	data, _ := json.Marshal(at)

	var back time.Time
	_ = json.Unmarshal(data, &back)
	fmt.Println(string(data))
	fmt.Println(back == at, back.Equal(at))
	// Output:
	// "2027-01-12T19:40:00+01:00"
	// false true
}

func Example_bigNumbers() {
	body := []byte(`{"transfer": 9007199254740993}`)

	var loose map[string]any
	_ = json.Unmarshal(body, &loose)
	show(loose)

	var exact struct {
		Transfer int64 `json:"transfer"`
	}
	_ = json.Unmarshal(body, &exact)
	show(exact)

	show(struct {
		Transfer int64 `json:"transfer,string"`
	}{exact.Transfer})
	// Output:
	// {"transfer":9007199254740992}
	// {"transfer":9007199254740993}
	// {"transfer":"9007199254740993"}
}

func TestStringOptionWantsAString(t *testing.T) {
	var v struct {
		Transfer int64 `json:"transfer,string"`
	}
	if err := json.Unmarshal([]byte(`{"transfer": 5}`), &v); err == nil {
		t.Error("a bare number was accepted")
	}
	var raw map[string]jsontext.Value
	if err := json.Unmarshal([]byte(`{"transfer": 9007199254740993}`), &raw); err != nil ||
		string(raw["transfer"]) != "9007199254740993" {
		t.Errorf("raw = %s, %v", raw["transfer"], err)
	}
}
