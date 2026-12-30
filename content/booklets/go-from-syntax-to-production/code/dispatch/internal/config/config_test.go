package config

import (
	"fmt"
	"strings"
	"testing"
	"time"
)

func env(m map[string]string) func(string) string {
	return func(k string) string { return m[k] }
}

func TestLoadReportsEveryProblem(t *testing.T) {
	_, err := Load(env(map[string]string{
		"DATABASE_URL":            "host=db password=x",
		"DISPATCH_OFFER_COURIERS": "0",
		"DISPATCH_OFFER_TTL":      "45",
		"DISPATCH_TELEMETRY":      "otlp",
		"DISPATCH_STAFF_TOKEN":    "short",
	}))
	for _, name := range []string{
		"DATABASE_URL", "DISPATCH_OFFER_COURIERS", "DISPATCH_OFFER_TTL", "DISPATCH_TELEMETRY",
		"DISPATCH_STAFF_TOKEN",
	} {
		if err == nil || !strings.Contains(err.Error(), name) {
			t.Errorf("error %v does not mention %s", err, name)
		}
	}
}

func TestSecretsAreNotPrinted(t *testing.T) {
	c, err := Load(env(map[string]string{
		"DATABASE_URL":         "postgres://u:hunter2@db/d?password=hunter3",
		"DISPATCH_STAFF_TOKEN": "hunter4-hunter4-hunter4-hunter4",
	}))
	if err != nil {
		t.Fatal(err)
	}
	for _, printed := range []string{fmt.Sprintf("%v", c), fmt.Sprintf("%+v", c), c.LogValue().String()} {
		if strings.Contains(printed, "hunter") {
			t.Errorf("secret in %s", printed)
		}
	}
}

func TestClockStartsWhereToldAndAdvances(t *testing.T) {
	start := time.Date(2027, 1, 12, 18, 40, 0, 0, time.UTC)
	c := Config{ClockStart: start, ClockEpoch: time.Now().Add(-time.Minute)}
	if got := c.Clock()().Sub(start); got < time.Minute || got > time.Minute+5*time.Second {
		t.Errorf("clock is %v after start, want about a minute", got)
	}
}
