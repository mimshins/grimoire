package streams

import (
	"embed"
	"io/fs"
	"path"
)

// Zones holds the settings of each zone, compiled into the program.
//
//go:embed zones
var Zones embed.FS

// Sizes adds up the exports in each directory of fsys.
func Sizes(fsys fs.FS) (map[string]int64, error) {
	sizes := map[string]int64{}
	add := func(name string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() || path.Ext(name) != ".gz" {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return err
		}
		sizes[path.Dir(name)] += info.Size()
		return nil
	}
	return sizes, fs.WalkDir(fsys, ".", add)
}
