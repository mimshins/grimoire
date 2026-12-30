package profiling

import (
	"bytes"
	"context"
	"encoding/json/v2"
	"fmt"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

// localRegister has the names in memory.
type localRegister struct{}

func (localRegister) Name(_ context.Context, courier int) (string, error) {
	return Couriers()[courier-firstCourier].Name, nil
}

func (localRegister) All(context.Context) (map[int]string, error) {
	names := make(map[int]string, couriers)
	for _, c := range Couriers() {
		names[c.ID] = c.Name
	}
	return names, nil
}

func ExampleStatementV3() {
	if err := StatementV3(context.Background(), os.Stdout, Year(3), localRegister{}); err != nil {
		fmt.Println(err)
	}
	// Output:
	// 924000,2026-01-01 11:00:00,Courier 330,1.5,8.05
	// 924001,2026-05-02 19:00:00,Courier 303,1.8,7.46
	// 924002,2026-09-01 03:00:00,Courier 482,1.2,7.49
}

func TestStatementsAgree(t *testing.T) {
	year := Year(2000)
	var want bytes.Buffer
	if err := StatementV1(t.Context(), &want, year, localRegister{}); err != nil {
		t.Fatal(err)
	}
	if got := strings.Count(want.String(), "\n"); got != 1996 {
		t.Errorf("%d lines, want 1996", got)
	}
	for v, write := range []Statement{
		StatementV2, StatementV3, StatementV4, StatementV5,
	} {
		var got bytes.Buffer
		if err := write(t.Context(), &got, year, localRegister{}); err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(got.Bytes(), want.Bytes()) {
			t.Errorf("version %d differs from version 1", v+2)
		}
	}
}

func TestQuote(t *testing.T) {
	for in, want := range map[string]string{
		"Wim Dekker": "Wim Dekker", "Dekker, Wim": `"Dekker, Wim"`, `W"im`: `"W""im"`, "": "",
	} {
		if got := quote(in); got != want {
			t.Errorf("quote(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestFlatIsCloseEnough(t *testing.T) {
	for _, d := range Year(1000) {
		round, flat := sphereKm(d.Track), flatKm(d.Track)
		if math.Abs(round-flat) > round/1000 {
			t.Fatalf("order %d: %f km on a sphere, %f flat", d.Order, round, flat)
		}
		if onMap := mapKm(d.Track); math.Abs(onMap-flat) > flat/1e12 {
			t.Fatalf("order %d: %f km flat, %f on the map", d.Order, flat, onMap)
		}
	}
}

func TestRemoteRegister(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/couriers":
			json.MarshalWrite(w, Couriers())
		case "/couriers/212":
			json.MarshalWrite(w, Courier{212, "Wim Dekker"})
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	register := RemoteRegister{server.URL, server.Client()}
	if name, err := register.Name(t.Context(), 212); err != nil || name != "Wim Dekker" {
		t.Errorf("Name(212) = %q, %v", name, err)
	}
	if _, err := register.Name(t.Context(), 7); err == nil {
		t.Error("Name(7) found somebody")
	}
	all, err := register.All(t.Context())
	if err != nil || len(all) != couriers || all[212] != "Wim Dekker" {
		t.Errorf("All() = %d names, %v", len(all), err)
	}
}

type zoneVersion struct {
	name string
	find func(Point) int
}

func zoneVersions() []zoneVersion {
	var v1, v2 []coverer
	var v3, v4 []Area
	for _, corners := range Survey() {
		v1 = append(v1, &zoneV1{corners})
		v2 = append(v2, &zoneV2{boxAround(corners), corners})
		v3 = append(v3, &zoneV3{boxAround(corners), corners})
		v4 = append(v4, &zoneV4{boxAround(corners), corners})
	}
	v5 := City()
	return []zoneVersion{
		{"v=1", func(p Point) int { return findCoverer(v1, p) }},
		{"v=2", func(p Point) int { return findCoverer(v2, p) }},
		{"v=3", func(p Point) int { return Find(v3, p) }},
		{"v=4", func(p Point) int { return Find(v4, p) }},
		{"v=5", func(p Point) int { return Find(v5, p) }},
	}
}

func TestZonesAgree(t *testing.T) {
	versions := zoneVersions()
	found := 0
	for _, d := range Year(400) {
		for _, p := range d.Track {
			want := versions[0].find(p)
			if want >= 0 {
				found++
			}
			for _, v := range versions[1:] {
				if got := v.find(p); got != want {
					t.Fatalf("%s: %v is in zone %d, want %d", v.name, p, got, want)
				}
			}
		}
	}
	if found == 0 {
		t.Error("no position is in a zone")
	}
}

func TestScreensAgree(t *testing.T) {
	board := NewBoard()
	board.Report(212, Point{52.0913, 5.1216})
	board.Report(217, Point{52.0921, 5.1220})
	v1, err1 := board.ScreenV1()
	v2, err2 := board.ScreenV2()
	if err1 != nil || err2 != nil || !bytes.Equal(v1, v2) {
		t.Errorf("%s, %v and %s, %v", v1, err1, v2, err2)
	}
}
