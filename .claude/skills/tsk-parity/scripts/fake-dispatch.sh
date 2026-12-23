#!/usr/bin/env bash
# Makes a throwaway store where T1 is dispatched to a running agent, with a stub herdr.
#
#   bash fake-dispatch.sh <tsk binary> <new dir>
#   source <new dir>/env      # then: tsk ..., and read $FAKE_LOG for what the agent got
#
# T1 is assigned to @bot and in review, with one passed and one failed check.
# FAKE_GONE=1 makes the stub report that the agent is gone.
set -euo pipefail
[ $# -eq 2 ] || { sed -n '2,8s/^# \{0,1\}//p' "$0" >&2; exit 2; }
tsk=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
mkdir -p "$2/bin" "$2/store" "$2/project" "$2/worktree"
dir=$(cd "$2" && pwd)
unset HERDR_ENV REX_BLOCK REX_SESSION TSK_AGENT

cat > "$dir/bin/herdr" <<'STUB'
#!/bin/sh
printf 'herdr %s\n' "$*" >> "$FAKE_LOG"
[ -n "${FAKE_GONE:-}" ] && { printf '{"result":{"panes":[]}}'; exit 0; }
case "$1 $2" in
  'pane list') printf '{"result":{"panes":[{"pane_id":"w1:p1","label":"t1-bot"}]}}' ;;
  'agent get') printf '{"result":{"agent":{"name":"t1-bot"}}}' ;;
  'pane get') printf '{"result":{"pane":{"label":"t1-bot","cwd":"/tmp"}}}' ;;
  *) printf '{}' ;;
esac
STUB
chmod +x "$dir/bin/herdr"
ln -sf "$tsk" "$dir/bin/tsk"
git -C "$dir/project" init -q
printf '[agent.bot]\ncommand = ["true"]\n' > "$dir/store/config.toml"

export TSK_STATE_DIR="$dir/store"
{
  "$tsk" add -t dispatched -p "$dir/project" --assignee bot
  "$tsk" status T1 started --no-dispatch
  "$tsk" status T1 review --done d --check passes --check fails
  "$tsk" checks T1 set 1 passed
  "$tsk" checks T1 set 2 failed
} > /dev/null
jq -c --arg wt "$dir/worktree" '.tasks[0].dispatch = {
  argv: ["true"], worktree: $wt, branch: "t1", host: "herdr", session: "w1", at: [1, 0]
}' "$dir/store/tsk.json" > "$dir/store/next.json"
mv "$dir/store/next.json" "$dir/store/tsk.json"
rm -f "$dir/store/tsk.json.1"

cat > "$dir/env" <<ENV
export PATH="$dir/bin:\$PATH" TSK_STATE_DIR="$dir/store" HERDR_ENV=1 FAKE_LOG="$dir/log"
unset REX_BLOCK REX_SESSION TSK_AGENT HERDR_BIN_PATH
ENV
echo "source $dir/env"
