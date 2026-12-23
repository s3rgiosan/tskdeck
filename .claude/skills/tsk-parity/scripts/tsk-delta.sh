#!/usr/bin/env bash
# Compares two tsk releases and runs tskdeck's contract test on both.
#
#   bash tsk-delta.sh <from> <to> <outdir> [--no-contract]
#   bash tsk-delta.sh 0.14.1 0.15.0 "$(mktemp -d)"
#
# Release binaries go in <outdir>. Every tsk run uses a throwaway store, so the
# installed tsk and the real board stay as they are. Exit 10: a contract test failed.
set -euo pipefail
unset HERDR_ENV REX_BLOCK REX_SESSION TSK_AGENT TSK_STATE_DIR

usage() { sed -n '2,8s/^# \{0,1\}//p' "$0" >&2; exit 2; }
[ $# -ge 3 ] || usage
FROM=${1#v} TO=${2#v} CONTRACT=${4:-}
mkdir -p "$3"
OUT=$(cd "$3" && pwd)
REPO=$(cd "$(dirname "$0")/../../../.." && pwd)
UPSTREAM=smarzban/tsk

case "$(uname -s)-$(uname -m)" in
  Darwin-arm64) TARGET=aarch64-apple-darwin ;;
  Darwin-x86_64) TARGET=x86_64-apple-darwin ;;
  Linux-aarch64) TARGET=aarch64-unknown-linux-musl ;;
  Linux-x86_64) TARGET=x86_64-unknown-linux-musl ;;
  *) echo "no tsk release for this platform" >&2; exit 1 ;;
esac

sha256() { if command -v sha256sum >/dev/null; then sha256sum "$@"; else shasum -a 256 "$@"; fi; }

fetch() { # <version>: puts the checked binary at $OUT/<version>/bin/tsk
  local dir="$OUT/$1" file="tsk-v$1-$TARGET.tar.gz"
  mkdir -p "$dir/bin"
  gh release download "v$1" -R "$UPSTREAM" -p "$file" -p SHA256SUMS -D "$dir" --clobber
  (cd "$dir" && grep -F "$file" SHA256SUMS > want.txt && sha256 -c want.txt >/dev/null)
  tar xzf "$dir/$file" -C "$dir/bin"
  [ "$("$dir/bin/tsk" --version)" = "tsk $1" ]
}

help_of() { # <version>: one help file per command
  local dir="$OUT/$1" cmd
  mkdir -p "$dir/help"
  "$dir/bin/tsk" --help > "$dir/help/_index"
  for cmd in $(awk '/^  [a-z]+ +[a-z]/ {print $1}' "$dir/help/_index"); do
    "$dir/bin/tsk" help "$cmd" > "$dir/help/$cmd" 2>/dev/null || rm -f "$dir/help/$cmd"
  done
}

KEYS='[paths | map(if type == "number" then "[]" else . end) | join(".")] | unique | .[]'

shape_of() { # <version>: seeds a store and records the JSON keys tsk writes
  local dir="$OUT/$1" tsk="$OUT/$1/bin/tsk" project
  export TSK_STATE_DIR="$dir/store"
  mkdir -p "$TSK_STATE_DIR" "$dir/shape" "$dir/project"
  project="$dir/project"
  {
    "$tsk" add -t one --desk --json > "$dir/shape/add.json"
    "$tsk" add -t two -p "$project" --thread th --assignee zed --json
    "$tsk" steps T1 add s1
    "$tsk" status T1 blocked --why q --needs n --option a
    "$tsk" reply T1 r
    "$tsk" status T1 review --done d --check c1 --check c2
    "$tsk" reply T1 feedback
    "$tsk" status T1 started --no-dispatch
    "$tsk" status T1 review --done d2 --check c3
    "$tsk" edit T2 --after T1
    # Commands newer than the oldest tsk that tskdeck supports.
    "$tsk" checks T1 set 1 failed || true
    "$tsk" edit T1 --due 2030-01-02 || true
    "$tsk" project title "$project" Titled || true
    "$tsk" artifacts T1 add https://example.com/x || true
  } > "$dir/shape/log.txt" 2>&1
  "$tsk" list --all --json > "$dir/shape/rows.json"
  "$tsk" list T1 --json > "$dir/shape/detail.json"
  for f in add rows detail; do jq -r "$KEYS" "$dir/shape/$f.json" > "$dir/shape/$f.keys"; done
  jq -r '.[0].activity[].kind' "$dir/shape/detail.json" | sort -u > "$dir/shape/activity.keys"
}

one() { fetch "$1" && help_of "$1" && shape_of "$1"; }

one "$FROM" & a=$!
one "$TO" & b=$!
{
  mkdir -p "$OUT/source"
  gh api "repos/$UPSTREAM/tarball/v$TO" > "$OUT/source.tar.gz"
  tar xzf "$OUT/source.tar.gz" -C "$OUT/source" --strip-components 1
} & c=$!
gh api "repos/$UPSTREAM/contents/CHANGELOG.md" -H 'Accept: application/vnd.github.raw' > "$OUT/changelog-latest.md" & d=$!
wait $a; wait $b; wait $c; wait $d
ln -sfn source/site/src/content/docs/docs "$OUT/docs"

awk -v from="## v$FROM" 'index($0, "## v") == 1 {on = 1} $0 == from {exit} on' "$OUT/source/CHANGELOG.md" > "$OUT/changelog.md"
diff -ruN "$OUT/$FROM/help" "$OUT/$TO/help" > "$OUT/help.diff" || true
for f in add rows detail activity; do
  echo "## $f"
  diff "$OUT/$FROM/shape/$f.keys" "$OUT/$TO/shape/$f.keys" || true
done > "$OUT/shape.diff"

# The older binary on a store the newer one wrote: what a user with two installs sees.
rc=0
TSK_STATE_DIR="$OUT/$TO/store" "$OUT/$FROM/bin/tsk" list --all > "$OUT/old-on-new-store.txt" 2>&1 || rc=$?
echo "exit $rc" >> "$OUT/old-on-new-store.txt"

contract() { # <version> <test binary>
  PATH="$OUT/$1/bin:$PATH" "$2" --ignored > "$OUT/contract-$1.txt" 2>&1
}
STATUS=0
if [ "$CONTRACT" != "--no-contract" ]; then
  bin=$(cargo test --manifest-path "$REPO/src-tauri/Cargo.toml" --test contract --no-run --message-format=json 2> "$OUT/cargo.txt" |
    jq -r 'select(.reason == "compiler-artifact" and .target.name == "contract") | .executable // empty' | tail -1)
  contract "$FROM" "$bin" & a=$!
  contract "$TO" "$bin" & b=$!
  wait $a || STATUS=10
  wait $b || STATUS=10
  grep -H '^test ' "$OUT"/contract-*.txt | sed "s|$OUT/||"
fi

echo
echo "read:"
ls "$OUT"/changelog.md "$OUT"/help.diff "$OUT"/shape.diff "$OUT"/old-on-new-store.txt
echo "$OUT/docs/"
exit $STATUS
