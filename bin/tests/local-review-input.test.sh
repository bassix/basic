#!/bin/bash
# Verify complete per-file coverage and redaction before evidence reaches the model.
set -euo pipefail
lib="$(cd "$(dirname "$0")/../lib" && pwd)"
box=$(mktemp -d)
trap 'rm -rf "$box"' EXIT
export BASIC_ROOT="$box" SYNTHETIC_API_TOKEN=synthetic-local-review-marker
printf '%s\n' '{"target":"develop","head":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}' > "$box/source.json"
printf '%s\n' '{"number":17,"title":"Review","body":"Keep both changes"}' > "$box/issue.json"
printf '%s\n' '[{"user":{"login":"po"},"body":"A public acceptance criterion"}]' > "$box/comments.json"
printf '%s\n' '[{"filename":"one.md"},{"filename":"two words.md"}]' > "$box/files.json"
printf '%s\n' 'diff --git a/one.md b/one.md' '+diff --git a/example b/example' 'diff --git a/two words.md b/two words.md' '+complete visible change' > "$box/diff"
python3 "$lib/local-review-input.py" "$box" 17
jq -e '.comments[0].body=="A public acceptance criterion" and (.files|length)==2 and (.files[1].diff|contains("+complete visible change")) and (.files[0].diff|contains("+diff --git"))' "$box/local-input.json" > /dev/null
# Scrubbing an issue or comment can conceal a requirement.
cp "$box/comments.json" "$box/complete.comments"
printf '%s\n' '[{"user":{"login":"po"},"body":"synthetic-local-review-marker"}]' > "$box/comments.json"
if python3 "$lib/local-review-input.py" "$box" 17 >/dev/null 2>&1; then exit 1; fi
[ ! -e "$box/local-input.json" ] && [ ! -e "$box/local-input.raw" ]
cp "$box/complete.comments" "$box/comments.json"
cp "$box/diff" "$box/complete.diff"
# Build a synthetic multiline redaction span without including it in this test's own diff.
printf '+-----%s %s-----\n' BEGIN 'PRIVATE KEY' >> "$box/diff"
printf '%s\n' '+synthetic content' >> "$box/diff"
printf '+-----%s %s-----\n' END 'PRIVATE KEY' >> "$box/diff"
if python3 "$lib/local-review-input.py" "$box" 17 >/dev/null 2>&1; then exit 1; fi
[ ! -e "$box/local-input.json" ] && [ ! -e "$box/local-input.raw" ]
cp "$box/complete.diff" "$box/diff"
printf '%s\n' 'diff --git a/unlisted b/unlisted' >> "$box/diff"
if python3 "$lib/local-review-input.py" "$box" 17 >/dev/null 2>&1; then exit 1; fi
[ ! -e "$box/local-input.json" ]
