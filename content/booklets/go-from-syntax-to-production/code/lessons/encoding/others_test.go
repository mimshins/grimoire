package encoding

import (
	"bytes"
	"encoding/base64"
	"encoding/csv"
	"encoding/gob"
	"encoding/hex"
	"encoding/json/v2"
	"encoding/xml"
	"fmt"
	"os"
	"testing"
	"time"
)

func Example_csv() {
	w := csv.NewWriter(os.Stdout)
	_ = w.Write([]string{"courier", "amount", "reason"})
	_ = w.Write([]string{"212", "18.50", `tube, 28"`})
	w.Flush()
	fmt.Println(w.Error())
	// Output:
	// courier,amount,reason
	// 212,18.50,"tube, 28"""
	// <nil>
}

func Example_xml() {
	type ticket struct {
		XMLName xml.Name `xml:"ticket"`
		Table   int      `xml:"table,attr"`
		Dishes  []string `xml:"dishes>dish"`
	}
	var t ticket
	err := xml.Unmarshal([]byte(
		`<ticket table="4"><dishes><dish>pide</dish><dish>kunefe</dish></dishes></ticket>`), &t)
	fmt.Println(t.Table, t.Dishes, err)
	// Output:
	// 4 [pide kunefe] <nil>
}

func Example_base64() {
	token := []byte{0xfb, 0xef, 0xff, 0x01}
	fmt.Println(base64.StdEncoding.EncodeToString(token))
	fmt.Println(base64.RawURLEncoding.EncodeToString(token))
	fmt.Println(hex.EncodeToString(token))
	// Output:
	// ++//AQ==
	// --__AQ
	// fbefff01
}

func Example_packet() {
	p := []byte{
		0x00, 0x00, 0x00, 0xd4,
		0x6b, 0x46, 0x73, 0x62,
		0x03, 0x1a, 0xda, 0x08,
		0x00, 0x4e, 0x26, 0xa4,
	}
	r, err := parsePacket(p)
	fmt.Println(r.Courier, r.At.Format(time.DateTime), r.Lat, r.Lng, err)
	// Output:
	// 212 2027-01-12 18:39:30 52.0914 5.1217 <nil>
}

func TestPacketIsSmall(t *testing.T) {
	data, err := json.Marshal(report{
		212, time.Date(2027, 1, 12, 18, 39, 30, 0, time.UTC), 52.0914, 5.1217,
	})
	if err != nil || len(data) != 73 {
		t.Errorf("%d bytes, %v: %s", len(data), err, data)
	}
}

func TestGobMatchesByName(t *testing.T) {
	type before struct {
		Courier int64
		Zone    string
	}
	type after struct {
		Zone  string
		Extra bool
	}
	var buf bytes.Buffer
	if err := gob.NewEncoder(&buf).Encode(before{212, "north"}); err != nil {
		t.Fatal(err)
	}
	var got after
	if err := gob.NewDecoder(&buf).Decode(&got); err != nil || got.Zone != "north" {
		t.Errorf("got %+v, %v", got, err)
	}
}
