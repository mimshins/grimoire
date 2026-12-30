package cli

import (
	"encoding/json/v2"
	"fmt"
	"log/slog"
	"net/url"
	"os"
	"strings"
	"testing"
)

func Example_shy() {
	type config struct {
		Addr     string
		Password Shy
	}
	c := config{Addr: ":8080", Password: "hunter2"}
	fmt.Printf("%v\n", c)
	fmt.Printf("%+v\n", c)
	fmt.Printf("%#v\n", c.Password)
	data, _ := json.Marshal(c)
	fmt.Println(string(data))

	type hidden struct{ password Shy }
	fmt.Println(hidden{"hunter2"})

	noTime := &slog.HandlerOptions{ReplaceAttr: func(_ []string, a slog.Attr) slog.Attr {
		if a.Key == slog.TimeKey {
			return slog.Attr{}
		}
		return a
	}}
	slog.New(slog.NewTextHandler(os.Stdout, noTime)).Info("starting", "config", c)
	slog.New(slog.NewJSONHandler(os.Stdout, noTime)).Info("starting", "config", c)
	// Output:
	// {:8080 [redacted]}
	// {Addr::8080 Password:[redacted]}
	// "hunter2"
	// {"Addr":":8080","Password":"hunter2"}
	// {hunter2}
	// level=INFO msg=starting config="{Addr::8080 Password:[redacted]}"
	// {"level":"INFO","msg":"starting","config":{"Addr":":8080","Password":"hunter2"}}
}

func TestSecretStaysSecret(t *testing.T) {
	type config struct {
		Password Secret
		hidden   Secret
	}
	c := config{NewSecret("hunter2"), NewSecret("hunter2")}
	data, err := json.Marshal(c)
	if err != nil {
		t.Fatal(err)
	}
	var logged strings.Builder
	slog.New(slog.NewTextHandler(&logged, nil)).Info("starting", "config", c)
	slog.New(slog.NewJSONHandler(&logged, nil)).Info("starting", "config", c, "alone", c.Password)
	for _, printed := range []string{
		fmt.Sprintf("%v", c), fmt.Sprintf("%+v", c), fmt.Sprintf("%#v", c),
		fmt.Sprintf("%q %x", c.Password, c.Password),
		string(data), logged.String(),
	} {
		if strings.Contains(printed, "hunter2") || strings.Contains(printed, "68756e74657232") {
			t.Errorf("secret in %s", printed)
		}
	}
	if c.Password.Reveal() != "hunter2" || (Secret{}).Reveal() != "" {
		t.Error("Reveal is wrong")
	}
}

func Example_parseError() {
	for _, typed := range []string{"postgres://dispatch:hunter2@db:54 32/dispatch"} {
		_, err := url.Parse(typed)
		fmt.Println(err)
	}
	// Output:
	// parse "postgres://dispatch:hunter2@db:54 32/dispatch": invalid port ":54 32" after host
}
