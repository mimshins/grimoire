// Command nogit prints its version, also when it was built without a .git
// directory, as in a container.
package main

import (
	"cmp"
	"fmt"
	"runtime/debug"
)

// version is set by the linker when the go command can't see the repository.
var version string

func main() {
	if info, ok := debug.ReadBuildInfo(); ok {
		version = cmp.Or(version, info.Main.Version)
	}
	fmt.Println(version)
}
