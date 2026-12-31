#!/bin/bash
# Compare key order without printing values; additional comment lines are allowed.
# --sync: when the environment lacks keys of .env.dist, back it up (.env.bak-<time>, mode 600) and insert them with their template
# comments and values (MAIL_PERSONAS arrives as 0: an existing installation opts in explicitly, #1668). Existing lines stay unchanged. Surplus keys are reported and kept; a duplicated key refuses the sync.
# Without --sync any difference (missing, surplus, duplicated or out of order) fails.
# For one release, GITEA_ADMIN_TOKEN aliases GITEA_BOT_TOKEN without rewriting the environment (#1989).
set -eu -o pipefail
. "$(dirname "$0")/_project.sh"
sync=0
[ "${1:-}" != --sync ] || { sync=1; shift; }
file=${1:-$PROJECT_DIR/.env}
dist=${2:-$PROJECT_DIR/.env.dist}
legacy_token=0
keys() {
  sed -nE 's/^(export )?([A-Z_][A-Z_0-9]*)=.*/\2/p' "$1" | awk -v legacy_token="$legacy_token" '
    { if (legacy_token && $0 == "GITEA_ADMIN_TOKEN") print "GITEA_BOT_TOKEN"; else print }
  '
}
[ -f "$file" ] && [ -f "$dist" ] || { echo 'Environment or template file is missing.' >&2; exit 1; }
if grep -qE '^(export )?GITEA_BOT_TOKEN=' "$dist" && grep -qE '^(export )?GITEA_ADMIN_TOKEN=' "$file"; then
  legacy_token=1
  echo 'WARNING: GITEA_ADMIN_TOKEN is deprecated; rename it to GITEA_BOT_TOKEN and use the project bot token from DevOps. Compatibility lasts one release; the instance admin token is retired.' >&2
fi
if [ "$(keys "$dist")" != "$(keys "$file")" ]; then
  echo 'Environment keys differ from .env.dist (missing, surplus, duplicated or out of order):' >&2
  diff -u <(keys "$dist") <(keys "$file") >&2 || true
  missing=$(comm -23 <(keys "$dist" | sort -u) <(keys "$file" | sort -u))
  surplus=$(comm -13 <(keys "$dist" | sort -u) <(keys "$file" | sort -u))
  dupes=$({ keys "$file" | sort | uniq -d; keys "$dist" | sort | uniq -d; } | sort -u)
  if [ "$sync" = 1 ] && [ -z "$dupes" ]; then
    # Group missing template blocks by the nearest preceding key already in the environment. Existing lines keep their
    # order and bytes, including a final line without a newline; surplus keys do not influence insertion positions.
    if [ -n "$missing" ]; then
      backup="$file.bak-$(date +%Y%m%d%H%M%S)"
      (umask 077; cp "$file" "$backup")
      tmp=$(mktemp "$file.sync-XXXXXX")
      trap 'rm -f "$tmp"' EXIT
      newline=0
      [ -n "$(tail -c1 "$backup")" ] || newline=1
      awk -v newline="$newline" -v legacy_token="$legacy_token" '
        function key(line) {
          if (!match(line, /^(export )?[A-Z_][A-Z_0-9]*=/)) return ""
          line = substr(line, RSTART, RLENGTH - 1)
          sub(/^export /, "", line)
          if (legacy_token && line == "GITEA_ADMIN_TOKEN") line = "GITEA_BOT_TOKEN"
          return line
        }
        phase == "existing" {
          k = key($0)
          if (k != "") exists[k] = 1
          lines++
          next
        }
        phase == "template" {
          k = key($0)
          if (k != "") {
            # An existing installation keeps its anonymous mail sink until it opts in (#1668): the switch arrives off.
            line = k == "MAIL_PERSONAS" ? "MAIL_PERSONAS=0" : $0
            if (k in exists) anchor = k
            else insert[anchor] = insert[anchor] comments line "\n"
            comments = ""
          } else if ($0 ~ /^[[:space:]]*(#|$)/) comments = comments $0 "\n"
          else comments = ""
          next
        }
        phase == "write" {
          if (FNR == 1) printf "%s", insert[""]
          k = key($0)
          printf "%s", $0
          if (FNR < lines || newline || (k != "" && insert[k] != "")) printf "\n"
          if (k != "") printf "%s", insert[k]
        }
        END { if (!lines) printf "%s", insert[""] }
      ' phase=existing "$backup" phase=template "$dist" phase=write "$backup" >"$tmp"
      cat "$tmp" >"$file"
      rm -f "$tmp"
      trap - EXIT
      echo "Inserted into $file (backup, mode 600: $backup): $(printf '%s' "$missing" | tr '\n' ' ')" >&2
    fi
    [ -z "$surplus" ] || echo "Surplus keys kept (not in .env.dist any more; remove them by hand when unused): $(printf '%s' "$surplus" | tr '\n' ' ')" >&2
    # Every template key is present now; only surplus keys or a different order remain, which --sync never rewrites.
    [ -z "$(comm -23 <(keys "$dist" | sort -u) <(keys "$file" | sort -u))" ] && exit 0
  fi
  if [ -n "$missing" ]; then
    echo "The environment lacks keys of the newer .env.dist: $(printf '%s' "$missing" | tr '\n' ' ')" >&2
    echo "Run bin/env-check.sh --sync: it backs up .env and inserts them in template order with comments and values; existing lines stay untouched." >&2
  fi
  exit 1
fi
