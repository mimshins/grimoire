// Package stamp tells a program what it was built from.
package stamp

import (
	"cmp"
	"fmt"
	"runtime/debug"
	"strings"
	"time"
)

// Version describes the running program in one line, for a person to read out.
func Version() string {
	info, ok := debug.ReadBuildInfo()
	if !ok {
		return "unknown version"
	}
	return describe(info)
}

func describe(info *debug.BuildInfo) string {
	settings := make(map[string]string, len(info.Settings))
	for _, s := range info.Settings {
		settings[s.Key] = s.Value
	}
	source := "no commit recorded"
	if revision := settings["vcs.revision"]; revision != "" {
		source = fmt.Sprintf("commit %.12s", revision)
		if at, err := time.Parse(time.RFC3339, settings["vcs.time"]); err == nil {
			source += " of " + at.Format("2 January 2006")
		}
	}
	version := cmp.Or(info.Main.Version, "no version")
	return fmt.Sprintf("%s, %s, %s %s/%s", version, source,
		info.GoVersion, settings["GOOS"], settings["GOARCH"])
}

// UserAgent names program and its version the way an HTTP header wants it.
func UserAgent(program string) string {
	version := "unknown"
	if info, ok := debug.ReadBuildInfo(); ok && info.Main.Version != "" {
		version = strings.Trim(info.Main.Version, "()") // "(devel)" is not a token
	}
	return program + "/" + version
}
