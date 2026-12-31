#!/bin/bash
# Fresh clones and repeated setup must not replace private agent configuration.
set -u
. "$(dirname "$0")/lib.sh"
root="$T_DIR/checkout with spaces"
mkdir -p "$root/bin" "$root/.agents/skills" "$root/.git"
cp "$T_ROOT/bin/agent-setup.sh" "$root/bin/"
cp -R "$T_ROOT/.agents/templates" "$root/.agents/templates"
cp "$T_ROOT/.gitignore" "$root/"
run "$root/bin/agent-setup.sh"
assert_rc 0 'fresh checkout prepares local defaults'
assert_file "$root/.claude/settings.json" 'Claude hooks are available'
assert_file "$root/.codex/hooks.json" 'Codex hooks are available'
assert_file "$root/.codex/config.toml" 'portable Codex configuration is available'
assert_eq "$(readlink "$root/.claude/skills")" ../.agents/skills 'Claude discovers canonical skills'
printf 'private user configuration\n' > "$root/.codex/config.toml"
printf 'private hooks\n' > "$root/.claude/settings.json"
rm "$root/.codex/hooks.json"
ln -s missing-private-hooks "$root/.codex/hooks.json"
run "$root/bin/agent-setup.sh"
assert_rc 0 'repeated setup succeeds with user configuration'
assert_eq "$(cat "$root/.codex/config.toml")" 'private user configuration' 'Codex configuration is untouched'
assert_eq "$(cat "$root/.claude/settings.json")" 'private hooks' 'Claude configuration is untouched'
assert_eq "$(readlink "$root/.codex/hooks.json")" missing-private-hooks 'even a dangling user link is preserved'
assert_not_contains "$T_OUT" 'private user configuration' 'private configuration is not printed'
rm "$root/.claude/skills"
mkdir -p "$root/.claude/skills" "$root/.agents/skills/graphify" "$root/.agents/skills/workflow"
printf 'user-owned skill\n' > "$root/.claude/skills/workflow"
run "$root/bin/agent-setup.sh"
assert_rc 0 'existing skill directories gain newly added canonical skills'
assert_eq "$(readlink "$root/.claude/skills/graphify")" '../../.agents/skills/graphify' 'Graphify is exposed in an existing Claude installation'
assert_eq "$(cat "$root/.claude/skills/workflow")" 'user-owned skill' 'a conflicting private skill is preserved'
rm -rf "$root/.claude/skills"
mkdir "$T_DIR/external-skills"
ln -s "$T_DIR/external-skills" "$root/.claude/skills"
run "$root/bin/agent-setup.sh"
assert_rc 0 'an external skill directory link is preserved'
assert_eq "$(count_files "$T_DIR/external-skills" '*')" 0 'no links are written through an external skill directory'
mkdir "$T_DIR/external"
rm -rf "$root/.claude"
ln -s "$T_DIR/external" "$root/.claude"
run "$root/bin/agent-setup.sh"
assert_rc 0 'a linked configuration directory is preserved'
assert_eq "$(count_files "$T_DIR/external" '*')" 0 'setup does not follow a configuration directory outside the checkout'
rm "$root/.claude"
mkdir "$root/.claude"
rm -rf "$root/.git"
git -C "$root" init -q
run git -C "$root" check-ignore .claude/settings.json .codex/config.toml
assert_rc 0 'both agent directories are ignored in a fresh repository'
run git -C "$T_ROOT" ls-files -- .claude .codex
assert_eq "$(cat "$T_OUT")" '' 'agent configuration directories never enter the tracked tree'
# #517: an existing JSON hook file gains only the Graphify prompt hook, with a backup, once.
printf '{"model": "own", "hooks": {"UserPromptSubmit": [{"hooks": [{"type": "command", "command": "own-hook"}]}]}}\n' \
  > "$root/.claude/settings.json"
rm -f "$root/.codex/hooks.json"
printf '{"hooks": {}}\n' > "$root/.codex/hooks.json"
run "$root/bin/agent-setup.sh"
assert_rc 0 'existing JSON hook files gain the Graphify hook'
assert_contains "$root/.claude/settings.json" 'ensure --quiet --hook' 'Claude settings run ensure on every prompt'
assert_contains "$root/.codex/hooks.json" 'ensure --quiet --hook' 'Codex hooks run ensure on every prompt'
assert_contains "$root/.claude/settings.json" 'own-hook' 'the own prompt hook stays'
assert_contains "$root/.claude/settings.json" '"model": "own"' 'other settings stay'
assert_eq "$(count_files "$root/.claude" 'settings.json.bak-*')" 1 'the previous Claude file is kept as a backup'
assert_eq "$(count_files "$root/.codex" 'hooks.json.bak-*')" 1 'the previous Codex file is kept as a backup'
assert_contains "$T_OUT" 'Added the Graphify hook' 'the change is reported'
run "$root/bin/agent-setup.sh"
assert_rc 0 'a second run succeeds'
assert_eq "$(grep -c 'graphify.sh' "$root/.claude/settings.json")" 1 'a second run adds no second Claude hook'
assert_eq "$(grep -c 'graphify.sh' "$root/.codex/hooks.json")" 1 'a second run adds no second Codex hook'
assert_eq "$(count_files "$root/.claude" 'settings.json.bak-*')" 1 'and writes no second backup'
assert_not_contains "$T_OUT" 'Added the Graphify hook' 'and reports no change'
finish
