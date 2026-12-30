#!/usr/bin/env bash
# Builds the scratch repository of chapter 14 in a new directory: dispatchctl
# with a history, the program Ruben has, a module proxy that holds money, and a
# key to sign with. Nothing leaves the machine.
# Usage: lab.sh directory. It needs Go, git, and ssh-keygen.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
code=$(cd "$here/../../.." && pwd)
mkdir "${1:?usage: lab.sh directory}"
lab=$(cd "$1" && pwd)
repo=$lab/dispatch

cache=$(cd "$code/lessons" && go env GOMODCACHE)
root=$(cd "$code/lessons" && go env GOROOT)
cat >"$lab/env.sh" <<END
export PATH="$lab/bin:$root/bin:\$PATH"
export GOBIN="$lab/bin" GOENV=off GOWORK=off
export GOPROXY="file://$lab/proxy,file://$cache/cache/download,https://proxy.golang.org"
export GONOSUMDB=example.com GOMODCACHE="$lab/cache" GOFLAGS=-modcacherw
export RELEASE_KEY="$lab/release_key"
END
(cd "$code/modproxy" && GOWORK=off go build -o "$lab/bin/modproxy" .)
. "$lab/env.sh"
export GOTOOLCHAIN=local
modproxy -proxy "$lab/proxy" -dir "$code/money" v1.1.0 >/dev/null
ssh-keygen -q -t ed25519 -N '' -C releases@example.com -f "$lab/release_key"

commit() { # author, date, message
	git -C "$repo" add -A
	local mail
	mail=$(printf %s "$1" | tr "[:upper:]" "[:lower:]")@example.com
	GIT_AUTHOR_NAME=$1 GIT_AUTHOR_EMAIL=$mail GIT_AUTHOR_DATE=$2 \
		GIT_COMMITTER_NAME=$1 GIT_COMMITTER_EMAIL=$mail GIT_COMMITTER_DATE=$2 \
		git -C "$repo" -c commit.gpgsign=false commit -q -m "$3"
}

# October: only the command-line tool, and amounts are cents.
mkdir -p "$repo/cmd"
git init -q -b main "$repo"
cp -R "$code/dispatch-flat/cmd/dispatchctl" "$repo/cmd/"
sed -E 's/(Food|Tip) +string/\1 int64/' "$code/dispatch-flat/cmd/dispatchctl/tables.go" |
	gofmt >"$repo/cmd/dispatchctl/tables.go"
printf 'module example.com/dispatch\n\ngo 1.27.2\n' >"$repo/go.mod"
commit Ines 2026-10-28T16:12:40Z "feat: ask for shifts and orders from a terminal"

# What Ruben got that day: built with an address that was never committed.
sed 's|http://127.0.0.1:8080|http://10.0.4.17:8080|' "$repo/cmd/dispatchctl/run.go" >"$lab/run.go"
mv "$lab/run.go" "$repo/cmd/dispatchctl/run.go"
(
	cd "$repo"
	export GOTOOLCHAIN=go1.27.2 CGO_ENABLED=0
	GOOS=windows GOARCH=amd64 go build -o "$lab/ruben/" ./cmd/dispatchctl
	go build -o "$lab/ruben/" ./cmd/dispatchctl
)
git -C "$repo" checkout -q cmd/dispatchctl/run.go

# December: the whole service, as it is in dispatch-flat.
cp -R "$code/dispatch-flat/." "$repo/"
commit Kofi 2026-12-14T09:05:11Z "feat: keep offers in Postgres, send money with its currency"

# The day of this chapter.
mkdir "$repo/internal/stamp"
cp "$code"/lessons/release/stamp/*.go "$repo/internal/stamp/"
git -C "$repo" apply "$here/version.patch"
commit Ines 2026-12-16T09:31:07Z "feat: dispatchctl can say what it is"
printf '/dist/\n' >"$repo/.gitignore"
cp "$here/goreleaser.yaml" "$repo/.goreleaser.yaml"
cp "$here/CHANGELOG.md" "$repo/"
commit Ines 2026-12-16T10:02:55Z "docs: a changelog for the people who use it"
git -C "$repo" tag v1.0.0
(cd "$repo" && go mod edit -dropreplace example.com/money && go get example.com/money@v1.1.0)
commit Kofi 2026-12-16T11:20:18Z "fix: take money from the proxy, not from next door"
git -C "$repo" tag v1.0.1

printf 'releases@example.com %s\n' "$(cut -d' ' -f1,2 "$lab/release_key.pub")" >"$lab/allowed_signers"

# Both tags go on the proxy, so that go install finds them.
for tag in v1.0.0 v1.0.1; do
	git clone -q --branch "$tag" "$repo" "$lab/src-$tag" 2>/dev/null
	modproxy -proxy "$lab/proxy" -dir "$lab/src-$tag" "$tag" >/dev/null
	rm -rf "$lab/src-$tag"
done

# The commit that chapter 14 prints for v1.0.1.
want=879cbc606c43
got=$(git -C "$repo" rev-parse --short=12 v1.0.1)
if [ "$got" != "$want" ]; then
	echo "v1.0.1 is commit $got here, and chapter 14 prints $want." >&2
	echo "The code has changed since the page was written. The commands still work." >&2
fi

echo "The repository is in $repo. Start with: . $lab/env.sh"
