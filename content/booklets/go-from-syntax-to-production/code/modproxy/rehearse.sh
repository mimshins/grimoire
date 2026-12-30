#!/usr/bin/env bash
# Rehearses the public release of a library: v0.1.0, v1.0.0, and a v2.0.0 that
# lives in a v2 directory. A bare repository in a scratch directory stands in
# for https://github.com/you/money, so nothing leaves the machine. It needs Go,
# git, and the network for gorelease.
set -euo pipefail

work=$(mktemp -d)
exp=v0.0.0-20261221221335-b60be12c2001

run() { # a command that has to work
	printf '\n$ %s\n' "$*"
	"$@" 2>&1
}
fails() { # a command that has to fail
	printf '\n$ %s\n' "$*"
	if "$@" 2>&1; then
		echo "rehearse: this should have failed" >&2
		exit 1
	fi
}

go_root=$(cd "$(dirname "$0")" && go env GOROOT)
export PATH="$work/bin:$go_root/bin:$PATH" GOTOOLCHAIN=local GOWORK=off
export GOBIN="$work/bin"
go install "golang.org/x/exp/cmd/gorelease@$exp"

# Git goes to the bare repository whenever it is asked for GitHub's.
git init -q --bare -b main "$work/github"
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL="$work/gitconfig"
git config --global "url.file://$work/github.insteadOf" https://github.com/you/money
git config --global user.name You
git config --global user.email you@example.com
git config --global advice.detachedHead false
export GOENV=off GOPROXY=direct GONOSUMDB=github.com/you
export GOMODCACHE="$work/cache" GOFLAGS=-modcacherw

mkdir "$work/money" && cd "$work/money"
cat >money.go <<'END'
// Package money is a stand-in for your library.
package money

// Cents is an amount.
type Cents int64

// Old will not survive.
func (c Cents) Old() int64 { return int64(c) }
END
echo "The license goes here." >LICENSE

echo "== The first release"
run go mod init github.com/you/money
run cat go.mod
run go mod edit -go=1.26.0
run git init -q -b main
run git remote add origin https://github.com/you/money
run go mod tidy
run go test ./...
fails gorelease -base=none -version=v0.1.0
run git add --all
run git commit -q -m "Prepare v0.1.0"
run gorelease -base=none -version=v0.1.0
run git tag v0.1.0
run git push -q origin main v0.1.0
run go list -m github.com/you/money@v0.1.0

echo "== v1.0.0"
run gorelease -version=v1.0.0
run git tag v1.0.0
run git push -q origin main v1.0.0

echo "== v2.0.0, in a directory"
run mkdir v2
run cp go.mod money.go LICENSE v2/
cd v2
run go mod edit -module=github.com/you/money/v2
sed '/Old/d' money.go >money.new && mv money.new money.go
run go mod tidy
run go test ./...
run git add --all
run git commit -q -m "Prepare v2.0.0"
run gorelease -base=github.com/you/money@v1.0.0 -version=v2.0.0
run git tag v2.0.0
run git push -q origin main v2.0.0

echo "== As a stranger"
mkdir "$work/stranger" && cd "$work/stranger"
run go mod init example.com/stranger
run go get github.com/you/money@latest github.com/you/money/v2@latest

echo "== The wrong tag"
cd "$work/money"
run git tag v2/v2.1.0
run git push -q origin v2/v2.1.0
run go list -m -versions github.com/you/money/v2
