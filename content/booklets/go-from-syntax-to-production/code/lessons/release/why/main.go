// Command why says how two Go programs were built differently.
package main

import (
	"debug/buildinfo"
	"fmt"
	"log"
	"maps"
	"os"
	"slices"
)

func main() {
	log.SetFlags(0)
	if len(os.Args) != 3 {
		log.Fatal("usage: why program program")
	}
	a, err := buildinfo.ReadFile(os.Args[1])
	if err != nil {
		log.Fatal(err)
	}
	b, err := buildinfo.ReadFile(os.Args[2])
	if err != nil {
		log.Fatal(err)
	}
	for _, line := range diff(a, b) {
		fmt.Println(line)
	}
}

// diff returns one line for each fact that differs, sorted by name.
func diff(a, b *buildinfo.BuildInfo) []string {
	left, right := facts(a), facts(b)
	names := maps.Clone(left)
	maps.Copy(names, right)
	var lines []string
	for _, name := range slices.Sorted(maps.Keys(names)) {
		if left[name] != right[name] {
			lines = append(lines, fmt.Sprintf("%s: %q, %q", name, left[name], right[name]))
		}
	}
	return lines
}

func facts(info *buildinfo.BuildInfo) map[string]string {
	f := map[string]string{
		"go":   info.GoVersion,
		"path": info.Path,
		"mod":  info.Main.Path + " " + info.Main.Version,
	}
	for _, m := range info.Deps {
		version := m.Version
		if m.Replace != nil {
			version += " => " + m.Replace.Path + " " + m.Replace.Version
		}
		f["dep "+m.Path] = version
	}
	for _, s := range info.Settings {
		f["build "+s.Key] = s.Value
	}
	return f
}
