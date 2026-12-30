package main

import (
	"bytes"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"time"

	"golang.org/x/mod/modfile"
	"golang.org/x/mod/module"
	"golang.org/x/mod/zip"
)

var errPublished = errors.New("published already, and a published version never changes")

// publish adds the module in dir to the proxy as the given version.
func publish(proxy, dir, version string, now time.Time) (module.Version, error) {
	goMod, err := os.ReadFile(filepath.Join(dir, "go.mod"))
	if err != nil {
		return module.Version{}, err
	}
	m := module.Version{Path: modfile.ModulePath(goMod), Version: version}
	if err := module.Check(m.Path, m.Version); err != nil {
		return m, err
	}

	var archive bytes.Buffer
	if err := zip.CreateFromDir(&archive, m, dir); err != nil {
		return m, fmt.Errorf("pack %s: %w", m, err)
	}
	info, err := json.Marshal(struct {
		Version string
		Time    time.Time
	}{version, now.UTC()})
	if err != nil {
		return m, err
	}

	path, err := module.EscapePath(m.Path)
	if err != nil {
		return m, err
	}
	name, err := module.EscapeVersion(version)
	if err != nil {
		return m, err
	}
	versions := filepath.Join(proxy, filepath.FromSlash(path), "@v")
	if err := os.MkdirAll(versions, 0o755); err != nil {
		return m, err
	}
	// shortcut: an interrupted run leaves a version without a line in the list.
	// Delete its files by hand. A proxy with users needs a real transaction.
	for ext, data := range map[string][]byte{
		".zip": archive.Bytes(), ".mod": goMod, ".info": info,
	} {
		err := write(filepath.Join(versions, name+ext), os.O_EXCL, data)
		if errors.Is(err, fs.ErrExist) {
			return m, fmt.Errorf("%s: %w", m, errPublished)
		}
		if err != nil {
			return m, err
		}
	}
	// The list comes last, so that it never names a version without files.
	return m, write(filepath.Join(versions, "list"), os.O_APPEND, []byte(version+"\n"))
}

func write(name string, flag int, data []byte) error {
	f, err := os.OpenFile(name, os.O_WRONLY|os.O_CREATE|flag, 0o644)
	if err != nil {
		return err
	}
	_, err = f.Write(data)
	return errors.Join(err, f.Close())
}
