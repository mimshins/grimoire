// Command shelf writes a module proxy to a directory: four invented modules in
// a few versions each, laid out as plain files. It prints the settings that
// make the go command use it.
//
//	eval "$(go run ./modules/shelf /tmp/shelf)"
package main

import (
	"archive/zip"
	"errors"
	"fmt"
	"log"
	"os"
	"path"
	"path/filepath"
	"strings"
)

// release is one version of one module.
type release struct {
	path, version string
	day           string // the commit date
	goMod, source string
}

func (r release) file() string { return path.Base(r.path) + ".go" }

func main() {
	log.SetFlags(0)
	if len(os.Args) != 2 {
		log.Fatal("usage: shelf <directory>")
	}
	dir, err := filepath.Abs(os.Args[1])
	if err != nil {
		log.Fatal(err)
	}
	if err := write(dir, releases); err != nil {
		log.Fatal(err)
	}
	// After a bar, the go command tries the next proxy on any error. After a
	// comma, "go get -u=patch" would stop here for modules not on the shelf.
	fmt.Printf("export GOPROXY='file://%s|https://proxy.golang.org'\n", filepath.ToSlash(dir))
	fmt.Println("export GONOSUMDB=example.com")
	fmt.Printf("export GOMODCACHE=%s\n", filepath.Join(dir, "cache"))
	fmt.Printf("export GOENV=%s\n", filepath.Join(dir, "env"))
	fmt.Println("export GOWORK=off")
}

// write stores every release in the layout that the go command asks a proxy
// for: a list of versions, and an .info, a .mod, and a .zip for each of them.
func write(dir string, all []release) error {
	lists := map[string]string{}
	for _, r := range all {
		at := filepath.Join(dir, filepath.FromSlash(r.path), "@v")
		if err := os.MkdirAll(at, 0o755); err != nil {
			return err
		}
		lists[at] += r.version + "\n"
		base := filepath.Join(at, r.version)
		info := fmt.Sprintf(`{"Version":%q,"Time":"%sT09:00:00Z"}`, r.version, r.day)
		err := errors.Join(
			os.WriteFile(base+".info", []byte(info), 0o644),
			os.WriteFile(base+".mod", []byte(r.goMod), 0o644),
			writeZip(base+".zip", r),
		)
		if err != nil {
			return fmt.Errorf("%s@%s: %w", r.path, r.version, err)
		}
	}
	for at, versions := range lists {
		if err := os.WriteFile(filepath.Join(at, "list"), []byte(versions), 0o644); err != nil {
			return err
		}
	}
	return nil
}

// writeZip packs the source of r. Every name in the archive starts with
// module@version.
func writeZip(name string, r release) (err error) {
	f, err := os.Create(name)
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, f.Close()) }()
	z := zip.NewWriter(f)
	for file, text := range map[string]string{"go.mod": r.goMod, r.file(): r.source} {
		w, err := z.Create(r.path + "@" + r.version + "/" + file)
		if err != nil {
			return err
		}
		if _, err := w.Write([]byte(text)); err != nil {
			return err
		}
	}
	return z.Close()
}

// mod returns the text of a go.mod file. Each requirement is "module version",
// with "// indirect" where it belongs.
func mod(head string, require ...string) string {
	text := head + "\n\ngo 1.26.0\n"
	if len(require) > 0 {
		text += "\nrequire (\n\t" + strings.Join(require, "\n\t") + "\n)\n"
	}
	return text
}
