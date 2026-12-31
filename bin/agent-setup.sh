#!/bin/bash
# Prepare ignored agent configuration; existing files and links belong to the user. The only addition to an existing
# hook file is the Graphify hook of the template (#517), with a backup next to the file; anything else stays untouched.
set -eu -o pipefail
[ $# -eq 0 ] || { echo 'Usage: bin/agent-setup.sh' >&2; exit 2; }
root=$(cd "$(dirname "$0")/.." && pwd)
umask 077
# add_graphify_hook <hook file> <template> appends the template's Graphify prompt hook to a readable JSON hook file
# whose prompt hooks do not call graphify.sh yet; files that are not JSON objects are left as they are.
add_graphify_hook() {
  command -v python3 >/dev/null || return 0
  python3 - "$1" "$2" <<'PY'
import json, shutil, sys, time
target, template = sys.argv[1:]
try:
    with open(target) as handle:
        data = json.load(handle)
except (OSError, ValueError):
    sys.exit(0)
hooks = data.get("hooks", {}) if isinstance(data, dict) else None
prompt = hooks.get("UserPromptSubmit", []) if isinstance(hooks, dict) else None
if not isinstance(prompt, list) or "graphify.sh" in json.dumps(prompt):
    sys.exit(0)
with open(template) as handle:
    wanted = [hook for hook in json.load(handle)["hooks"]["UserPromptSubmit"] if "graphify.sh" in json.dumps(hook)]
shutil.copy2(target, target + ".bak-" + time.strftime("%Y%m%d-%H%M%S"))
hooks["UserPromptSubmit"] = prompt + wanted
data["hooks"] = hooks
with open(target, "w") as handle:
    json.dump(data, handle, indent=2)
    handle.write("\n")
print("Added the Graphify hook (#517) to " + target + "; the previous file is kept as a .bak copy.")
PY
}
for agent in claude codex; do
  directory="$root/.$agent"
  if [ -L "$directory" ]; then
    echo "Preserved .$agent symlink; local setup skipped for this directory."
    continue
  fi
  mkdir -p "$directory"
  case "$agent" in
    claude) files='claude-settings.json:settings.json' ;;
    codex) files='codex-hooks.json:hooks.json codex-config.toml:config.toml' ;;
  esac
  for entry in $files; do
    source="$root/.agents/templates/${entry%:*}"
    target="$directory/${entry#*:}"
    if [ ! -e "$target" ] && [ ! -L "$target" ]; then
      cp -n "$source" "$target"
    elif [ "${target%.json}" != "$target" ] && [ -f "$target" ] && [ ! -L "$target" ]; then
      add_graphify_hook "$target" "$source" || echo "Graphify hook not added to $target (#517)." >&2
    fi
  done
  if [ "$agent" = claude ] && [ ! -e "$directory/skills" ] && [ ! -L "$directory/skills" ]; then
    ln -s ../.agents/skills "$directory/skills"
  fi
  if [ "$agent" = claude ] && [ -d "$directory/skills" ] && [ ! -L "$directory/skills" ]; then
    for skill in "$root"/.agents/skills/*; do
      [ -d "$skill" ] || continue
      target="$directory/skills/$(basename "$skill")"
      if [ ! -e "$target" ] && [ ! -L "$target" ]; then
        ln -s "../../.agents/skills/$(basename "$skill")" "$target"
      fi
    done
  fi
done
echo 'Local agent configuration prepared; existing files and links were preserved.'
if [ "${BASIC_GRAPHIFY:-1}" = 1 ] && [ -x "$root/bin/graphify.sh" ]; then
  "$root/bin/graphify.sh" ensure || echo 'Graphify index not prepared; run bin/graphify.sh ensure (#517).' >&2
fi
