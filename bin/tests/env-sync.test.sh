#!/bin/bash
# Key coverage and placeholder checks of .env.dist.
set -u
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/_project.sh"
dist="$T_ROOT/.env.dist"
cp "$dist" "$T_DIR/identical.env"
run "$T_ROOT/bin/env-check.sh" "$T_DIR/identical.env" "$dist"
assert_rc 0 'copied template has identical keys and order'
for mode in prod dev staging; do
  sed "s/^DOCKER_MODE=.*/DOCKER_MODE=$mode/" "$dist" > "$T_DIR/setup.env"
  run env DOCKER_ENV_FILE="$T_DIR/setup.env" "$T_ROOT/bin/setup.sh" --secrets-only
  assert_rc 0 "$mode setup succeeds"
  if [ "$mode" = prod ]; then
    assert_contains "$T_OUT" 'skipping persona mailboxes' 'production explains the skip'
    expected=0
  else
    expected=6
  fi
  assert_eq "$expected" "$(grep -cE '^MAIL_PERSONA_[A-Z_]+=.' "$T_DIR/setup.env")" "$mode persona values"
done
# One-release compatibility accepts the old name in place, never moves or copies its value.
sed 's/^GITEA_BOT_TOKEN=$/GITEA_ADMIN_TOKEN=legacy-token-canary/' "$dist" > "$T_DIR/token.env"
cp "$T_DIR/token.env" "$T_DIR/token.before"
for option in plain sync; do
  if [ "$option" = sync ]; then
    run "$T_ROOT/bin/env-check.sh" --sync "$T_DIR/token.env" "$dist"
  else
    run "$T_ROOT/bin/env-check.sh" "$T_DIR/token.env" "$dist"
  fi
  assert_rc 0 "$option: legacy token key passes for one release"
  assert_contains "$T_ERR" 'rename it to GITEA_BOT_TOKEN' "$option: migration warning names the new key"
  assert_not_contains "$T_ERR" legacy-token-canary "$option: warning never exposes the token"
  assert_not_contains "$T_OUT" legacy-token-canary "$option: stdout never exposes the token"
  cmp -s "$T_DIR/token.before" "$T_DIR/token.env" && pass "$option: legacy environment stays unchanged" || fail "$option: legacy environment changed"
done
assert_eq 0 "$(count_files "$T_DIR" 'token.env.bak-*')" 'alias alone needs no backup or inserted key'
sed '/^GITEA_ADMIN_TOKEN=/d' "$T_DIR/token.before" > "$T_DIR/token-unordered.env"
printf 'GITEA_ADMIN_TOKEN=legacy-token-canary\n' >> "$T_DIR/token-unordered.env"
run "$T_ROOT/bin/env-check.sh" "$T_DIR/token-unordered.env" "$dist"
assert_rc 1 'legacy alias in the wrong position still fails'
sed 's/^GITEA_ADMIN_TOKEN=/export GITEA_ADMIN_TOKEN=/' "$T_DIR/token.before" > "$T_DIR/token-export.env"
run "$T_ROOT/bin/env-check.sh" "$T_DIR/token-export.env" "$dist"
assert_rc 0 'export syntax also supports the legacy alias'
# Sync must also recognize the alias when inserting unrelated keys next to it.
sed '/^# GITEA_TOKEN_CLAUDE:/d; /^GITEA_TOKEN_CLAUDE=/d' "$T_DIR/token.before" > "$T_DIR/token.env"
run "$T_ROOT/bin/env-check.sh" --sync "$T_DIR/token.env" "$dist"
assert_rc 0 'legacy alias permits syncing an unrelated missing key'
cmp -s "$T_DIR/token.before" "$T_DIR/token.env" && pass 'sync keeps the alias position and value' || fail 'sync changed alias position or value'
{ cat "$T_DIR/token.before"; printf 'GITEA_BOT_TOKEN=second-token-canary\n'; } > "$T_DIR/both.env"
cp "$T_DIR/both.env" "$T_DIR/both.before"
for option in plain sync; do
  if [ "$option" = sync ]; then
    run "$T_ROOT/bin/env-check.sh" --sync "$T_DIR/both.env" "$dist"
  else
    run "$T_ROOT/bin/env-check.sh" "$T_DIR/both.env" "$dist"
  fi
  assert_rc 1 "$option: both token names fail as a duplicate"
  cmp -s "$T_DIR/both.before" "$T_DIR/both.env" && pass "$option: conflicting names are untouched" || fail "$option: conflicting names were changed"
  assert_not_contains "$T_ERR" token-canary "$option: conflict diagnostics expose no values"
done
printf '\n# Local note\n' >> "$T_DIR/identical.env"
run "$T_ROOT/bin/env-check.sh" "$T_DIR/identical.env" "$dist"
assert_rc 0 'additional comments do not affect parity'
printf 'UNEXPECTED=canary-value-never-print\n' >> "$T_DIR/identical.env"
run "$T_ROOT/bin/env-check.sh" "$T_DIR/identical.env" "$dist"
assert_rc 1 'surplus key fails'
assert_not_contains "$T_ERR" canary-value-never-print 'parity diagnostics do not expose values'
sed '/^DB_USER=/d' "$dist" > "$T_DIR/missing.env"
run "$T_ROOT/bin/env-check.sh" "$T_DIR/missing.env" "$dist"
assert_rc 1 'missing key fails'
# --sync inserts missing keys and only reports a surplus key (#1222); without --sync the surplus still fails.
{ grep -v '^DB_USER=' "$dist"; printf 'LEGACY_DROPPED_KEY=canary-surplus-value\n'; } > "$T_DIR/sync.env"
run "$T_ROOT/bin/env-check.sh" --sync "$T_DIR/sync.env" "$dist"
assert_rc 0 'sync inserts the missing key although a surplus key exists'
assert_contains "$T_ERR" 'Surplus keys kept' 'the surplus key is reported'
assert_contains "$T_ERR" LEGACY_DROPPED_KEY 'the surplus key is named'
assert_not_contains "$T_ERR" canary-surplus-value 'the surplus value is not printed'
assert_eq 1 "$(grep -c '^DB_USER=' "$T_DIR/sync.env")" 'the missing key was inserted once'
assert_eq 1 "$(grep -c '^LEGACY_DROPPED_KEY=canary-surplus-value$' "$T_DIR/sync.env")" 'the surplus line is untouched'
run "$T_ROOT/bin/env-check.sh" "$T_DIR/sync.env" "$dist"
assert_rc 1 'without --sync the surplus key still fails'
{ cat "$dist"; printf 'DB_USER=twice\n'; } > "$T_DIR/dupe.env"
sed -i.orig '/^DB_ROOT_PASSWORD=/d' "$T_DIR/dupe.env"
cp "$T_DIR/dupe.env" "$T_DIR/dupe.before"
run "$T_ROOT/bin/env-check.sh" --sync "$T_DIR/dupe.env" "$dist"
assert_rc 1 'sync refuses a duplicated key'
cmp -s "$T_DIR/dupe.env" "$T_DIR/dupe.before" && pass 'duplicate refusal leaves the environment unchanged' || fail 'duplicate refusal changed the environment'
assert_eq 0 "$(count_files "$T_DIR" 'dupe.env.bak-*')" 'duplicate refusal creates no backup'

# Small fixtures cover insertion positions, contiguous missing keys, comments and exact preservation of existing content.
cat > "$T_DIR/positions.dist" <<'ENV'
# First template comment
A=template-a

# Middle template comment
# Second comment line
export B=canary-template-value
C=template-c
# Last template comment
D=template-d
ENV
for position in middle start end empty; do
  envfile="$T_DIR/$position.env"
  expected="$T_DIR/$position.expected"
  case "$position" in
    middle)
      printf '# Operator note\nA=canary-existing-value\nlocal="line one\nline two"\nD=operator-d' > "$envfile"
      { printf '# Operator note\nA=canary-existing-value\n'; sed -n '3,7p' "$T_DIR/positions.dist"; printf 'local="line one\nline two"\nD=operator-d'; } > "$expected" ;;
    start)
      printf '# Operator note\nC=operator-c\nD=operator-d\n' > "$envfile"
      { sed -n '1,6p' "$T_DIR/positions.dist"; cat "$envfile"; } > "$expected" ;;
    end)
      printf 'A=operator-a\nexport B=operator-b\nC=operator-c' > "$envfile"
      { cat "$envfile"; printf '\n'; sed -n '8,9p' "$T_DIR/positions.dist"; } > "$expected" ;;
    empty)
      : > "$envfile"
      cp "$T_DIR/positions.dist" "$expected" ;;
  esac
  cp "$envfile" "$T_DIR/$position.before"
  chmod 640 "$envfile"
  run "$T_ROOT/bin/env-check.sh" --sync "$envfile" "$T_DIR/positions.dist"
  assert_rc 0 "$position: sync inserts missing keys"
  cmp -s "$expected" "$envfile" && pass "$position: template blocks are inserted and existing bytes preserved" || fail "$position: unexpected synced content"
  for canary in canary-existing-value canary-template-value; do
    assert_not_contains "$T_OUT" "$canary" "$position: stdout never exposes values"
    assert_not_contains "$T_ERR" "$canary" "$position: stderr never exposes values"
  done
  backup=$(printf '%s\n' "$envfile".bak-*)
  cmp -s "$backup" "$T_DIR/$position.before" && pass "$position: backup equals the original" || fail "$position: backup differs"
  assert_eq 600 "$(stat -c %a "$backup" 2>/dev/null || stat -f %Lp "$backup")" "$position: backup is mode 600"
  assert_eq 640 "$(stat -c %a "$envfile" 2>/dev/null || stat -f %Lp "$envfile")" "$position: environment permissions are preserved"
  run "$T_ROOT/bin/env-check.sh" "$envfile" "$T_DIR/positions.dist"
  assert_rc 0 "$position: plain check passes after sync"
  run "$T_ROOT/bin/env-check.sh" --sync "$envfile" "$T_DIR/positions.dist"
  assert_rc 0 "$position: repeated sync succeeds"
  cmp -s "$expected" "$envfile" && pass "$position: repeated sync changes nothing" || fail "$position: repeated sync changed content"
  assert_eq 1 "$(count_files "$T_DIR" "$position.env.bak-*")" "$position: repeated sync creates no additional backup"
done

# Inserting a missing key must never sort existing keys, even if they are already out of order.
printf 'D=operator-d\nA=operator-a\nC=operator-c\n' > "$T_DIR/unordered.env"
{ printf 'D=operator-d\nA=operator-a\n'; sed -n '3,6p' "$T_DIR/positions.dist"; printf 'C=operator-c\n'; } > "$T_DIR/unordered.expected"
run "$T_ROOT/bin/env-check.sh" --sync "$T_DIR/unordered.env" "$T_DIR/positions.dist"
assert_rc 0 'sync inserts missing keys without repairing an existing order mismatch'
cmp -s "$T_DIR/unordered.expected" "$T_DIR/unordered.env" && pass 'existing keys stay in their original order' || fail 'existing keys were reordered'
run "$T_ROOT/bin/env-check.sh" "$T_DIR/unordered.env" "$T_DIR/positions.dist"
assert_rc 1 'plain check still reports an existing order mismatch'
{ cat "$T_DIR/positions.dist"; printf 'A=duplicate-template-value\n'; } > "$T_DIR/duplicate.dist"
cp "$T_DIR/start.before" "$T_DIR/template-dupe.env"
run "$T_ROOT/bin/env-check.sh" --sync "$T_DIR/template-dupe.env" "$T_DIR/duplicate.dist"
assert_rc 1 'sync refuses duplicated template keys'
cmp -s "$T_DIR/start.before" "$T_DIR/template-dupe.env" && pass 'template duplicate refusal leaves the environment unchanged' || fail 'template duplicate refusal changed the environment'
for key in APP_SECRET SETUP_TOKEN SECRETS_KEY DB_PASSWORD DB_ROOT_PASSWORD PG_PASSWORD GITEA_TOKEN GITEA_BOT_TOKEN GITEA_PACKAGE_TOKEN; do
  assert_eq "$(env_value "$dist" "$key")" '' "$key stays empty in the template"
done
assert_eq bassix "$(env_value "$dist" GITEA_PACKAGE_USER)" 'package push user defaults to the token owner'
# Package credentials join older environments through the generic template-driven expectations, without loading .env.
grep -v '^GITEA_PACKAGE_' "$dist" > "$T_DIR/package.env"
run "$T_ROOT/bin/env-check.sh" "$T_DIR/package.env" "$dist"
assert_rc 1 'missing package credential keys fail parity'
run "$T_ROOT/bin/env-check.sh" --sync "$T_DIR/package.env" "$dist"
assert_rc 0 'sync inserts package credential keys'
assert_eq '' "$(env_value "$T_DIR/package.env" GITEA_PACKAGE_TOKEN)" 'synced package token stays empty'
run "$T_ROOT/bin/env-check.sh" "$T_DIR/package.env" "$dist"
assert_rc 0 'synced package keys pass parity in template order'
vars=$(cat "$T_ROOT"/docker-compose* | grep -oE '(^|[^$])\$\{[A-Z_][A-Z_0-9]*' | sed -E 's/.*\$\{//' | sort -u)
for key in $vars; do
  if env_value "$dist" "$key" >/dev/null; then pass "template defines $key"; else fail "template is missing $key"; fi
done
# An existing installation that syncs the persona keys keeps its anonymous sink (#1668): the switch arrives as 0, never as
# the template's 1, and the empty logins and passwords stay empty until the explicit provisioning step fills them.
grep -vE '^MAIL_PERSONA' "$dist" > "$T_DIR/legacy.env"
run "$T_ROOT/bin/env-check.sh" --sync "$T_DIR/legacy.env" "$dist"
assert_rc 0 'sync inserts the persona keys into an existing installation'
assert_eq 'MAIL_PERSONAS=0' "$(grep '^MAIL_PERSONAS=' "$T_DIR/legacy.env")" 'an existing installation receives the switch off'
assert_eq 'MAIL_PERSONAS=1' "$(grep '^MAIL_PERSONAS=' "$dist")" 'a new installation starts with the switch on'
for key in MAIL_PERSONA_ADMIN MAIL_PERSONA_EDITORIAL MAIL_PERSONA_CONTACT MAIL_PERSONA_ADMIN_PASSWORD MAIL_PERSONA_EDITORIAL_PASSWORD MAIL_PERSONA_CONTACT_PASSWORD; do
  assert_eq "$key=" "$(grep "^$key=" "$T_DIR/legacy.env")" "$key arrives empty"
done
run "$T_ROOT/bin/env-check.sh" "$T_DIR/legacy.env" "$dist"
assert_rc 0 'the synced installation passes the plain check'
# Exercise default paths in an isolated checkout; never inspect the real ignored environment.
mkdir "$T_DIR/defaults"
cp "$dist" "$T_DIR/defaults/.env.dist"
cp "$dist" "$T_DIR/defaults/.env"
DOCKER_LIST_ROOT="$T_DIR/defaults" run "$T_ROOT/bin/env-check.sh"
assert_rc 0 'default environment and template paths follow the project root'
finish
