#!/bin/bash
# bin/demo.sh --fresh and bin/demo-fresh.sh (#985) on a temporary native SQLite project with stubs: no runtime, no real backup.
set -u
. "$(dirname "$0")/lib.sh"
root="$T_DIR/project"
mkdir -p "$root/bin/lib" "$root/fixtures/demo/web-agency" "$root/mcr/tools" "$root/backend/var/data" "$root/backend/var/media/public/x" "$T_DIR/stubs" "$root/other"
cp "$T_ROOT/bin/demo.sh" "$T_ROOT/bin/demo-fresh.sh" "$T_ROOT/bin/ensure-role-accounts.sh" "$root/bin/"
cp "$T_ROOT/bin/lib/"{stack-work,fs-probe}.sh "$T_ROOT/bin/lib/common.sh" "$T_ROOT/bin/lib/store-guard.sh" "$root/bin/lib/"
printf '{}\n' > "$root/fixtures/demo/web-agency/set.json"
db="$root/backend/var/data/basic.sqlite"
calls="$T_DIR/calls"
cat > "$root/bin/fixtures.sh" <<'STUB'
#!/bin/bash
printf 'fixtures %s\n' "$*" >> "$DEMO_CALLS"
echo demo >> "$DEMO_DB"
STUB
# backup stub: records the database state at that moment; writes an archive with a manifest like bin/backup.sh
cat > "$root/bin/backup.sh" <<'STUB'
#!/bin/bash
if [ -n "${CHECK_RESET:-}" ]; then
  [ "${MIGRATION_STACK_LOCK:-}" = "$CHECK_RESET" ] && : <&5 || exit 1
fi
printf 'backup (db: %s)\n' "$(head -n 1 "$DEMO_DB" 2>/dev/null)" >> "$DEMO_CALLS"
[ "${BACKUP_RC:-0}" = 0 ] || exit 1
while [ $# -gt 0 ]; do [ "$1" = --result-file ] && out=$2; shift; done
archive="${BACKUP_DIR:-$DEMO_DIR}/backup.tar.gz"; mkdir -p "$(dirname "$archive")"
if [ "${BACKUP_EMPTY:-0}" = 1 ]; then : > "$archive"; else
  mkdir -p "$DEMO_DIR/m"; files='[{"path":"db/database.sqlite"},{"path":"media/public/x/img.webp"}]'
  [ "${BACKUP_NO_DB:-0}" = 0 ] || files='[{"path":"media/public/x/img.webp"}]'
  [ "${BACKUP_NO_MEDIA:-0}" = 0 ] || files='[{"path":"db/database.sqlite"}]'
  printf '{"generator":"basic bin/backup.sh","engine":"sqlite","files":%s,"finished_at":"2026-11-11T00:00:00Z"}\n' "$files" > "$DEMO_DIR/m/manifest.json"
  [ "${BACKUP_BAD_MANIFEST:-0}" = 1 ] && printf '{}\n' > "$DEMO_DIR/m/manifest.json"
  tar -czf "$archive" -C "$DEMO_DIR/m" manifest.json
fi
printf '%s\n' "$archive" > "$out"
STUB
cat > "$root/bin/dev-native-console.sh" <<'STUB'
#!/bin/bash
printf 'console %s\n' "$*" >> "$DEMO_CALLS"
[ "${CONSOLE_FAIL:-0}" = 0 ] || exit 1
if [ -n "${CHECK_RESET:-}" ] && [ "$1" != about ]; then
  python3 -c 'import fcntl, sys
with open(sys.argv[1]) as lock:
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        sys.exit(0)
    sys.exit(1)' "$CHECK_RESET/.work-lock" 5<&- || exit 1
fi
case "$1" in
  cache:pool:clear)
    [ "$2" = insights.dedupe ] || exit 1
    exit "${DEDUPE_FAIL:-0}" ;;
  doctrine:migrations:migrate) echo migrated > "$DEMO_DB" ;;
  app:seed) echo seed >> "$DEMO_DB" ;;
  app:staff:ensure) printf '{"status":"created","%s":"%s"}\n' password "$DEMO_PW" ;;
esac
STUB
cat > "$T_DIR/stubs/node" <<'STUB'
#!/bin/bash
printf 'node %s\n' "$*" >> "$DEMO_CALLS"
echo accounts >> "$DEMO_DB"
STUB
chmod +x "$root/bin/"*.sh "$T_DIR/stubs/node"
export BASIC_ROOT="$root" PATH="$T_DIR/stubs:$PATH" DEMO_CALLS="$calls" DEMO_DB="$db" DEMO_DIR="$T_DIR" QA_ACCOUNTS_FILE="$T_DIR/registry.json" DEMO_PW=synthetic-value-$$
unset CI DOCKER_MODE BACKUP_DIR MEDIA_VOLUME_PATH MAIL_VOLUME_PATH
reset() { : > "$calls"; mkdir -p "$root/backend/var/media/public/x" "$root/backend/var/mail/2026/11"; : > "$root/backend/var/mail/2026/11/outbox.eml"; : > "$root/backend/var/mail/deletions.jsonl"; echo junk > "$db"; : > "$root/backend/var/media/public/x/img.webp"; : > "$root/other/keep.txt"; rm -f "$T_DIR/registry.json"; }

reset
run "$root/bin/demo.sh" --set web-agency --fresh --native
assert_rc 0 'without --yes the plan is printed'
assert_contains "$T_OUT" 'DELETE private/, public/ and protected/ inside the media storage' 'the plan names what is deleted'
assert_contains "$T_OUT" "$root/backend/var/media" 'and where'
assert_contains "$T_OUT" 'Nothing was changed' 'and says nothing happened'
assert_eq "$(cat "$db")" junk 'the database is untouched'
[ -f "$root/backend/var/media/public/x/img.webp" ] && pass 'the media storage is untouched' || fail 'media was deleted without --yes'
assert_eq "$(cat "$calls")" '' 'no backup, no console, no import'
run "$root/bin/demo.sh" --set web-agency --fresh --native --no-accounts
assert_rc 0 'a no-accounts dry run still prints its plan'
assert_contains "$T_OUT" 'role accounts skipped by --no-accounts' 'the plan names the skipped accounts step'
assert_not_contains "$T_OUT" 'ensure the role accounts' 'the plan never promises accounts when skipped'
assert_eq "$(cat "$calls")" '' 'the no-accounts dry run performs no operations'

# --ask (#2600): the operator of a live site types the name; anything else changes nothing
for answer in '' yes other; do
  reset
  run bash -c 'printf "%s\n" "$1" | "$2" --set web-agency --fresh --native --no-accounts --ask' bash "$answer" "$root/bin/demo.sh"
  assert_rc 0 "the answer '$answer' ends without an error"
  assert_contains "$T_OUT" "This deletes the database, 2 media entries and the stored mails of 'native'" 'the question names what goes'
  assert_contains "$T_OUT" 'The answer was not the name. Nothing was changed.' "the answer '$answer' changes nothing"
  assert_eq "$(cat "$calls")" '' 'no backup, no console, no import'
  assert_eq "$(cat "$db")" junk 'the database is untouched'
done
reset
run bash -c '"$1" --set web-agency --fresh --native --no-accounts --yes --ask < /dev/null' bash "$root/bin/demo.sh"
assert_contains "$T_OUT" 'Nothing was changed.' 'without an answer nothing is changed, also with --yes'
assert_eq "$(cat "$db")" junk 'the database is untouched without an answer'
reset
run bash -c 'echo native | "$1" --set web-agency --fresh --native --no-accounts --ask' bash "$root/bin/demo.sh"
assert_rc 0 'the name starts the rebuild'
assert_contains "$calls" 'backup (db: junk)' 'after a backup of the old database'
assert_contains "$calls" 'fixtures --native web-agency --force' 'and the import needs no second confirmation'

reset
run env DOCKER_MODE=prod "$root/bin/demo.sh" --set web-agency --fresh --yes
assert_rc 1 'a host that is not recognisably a development stack is production: refused without --force'
assert_contains "$T_ERR" 'production' 'and says why'
assert_eq "$(cat "$db")" junk 'nothing was deleted'
run "$root/bin/demo.sh" --set web-agency --fresh --yes --environment production
assert_rc 1 'an explicit production without --force is refused'
run "$root/bin/demo.sh" --set web-agency --yes --environment production --force
assert_rc 1 'production is not an environment of a plain load'
assert_eq "$(cat "$calls")" '' 'no call happened'

reset
run env BACKUP_RC=1 "$root/bin/demo.sh" --set web-agency --fresh --native --yes
assert_rc 1 'a failed backup aborts'
assert_eq "$(cat "$db")" junk 'before the database is touched'
[ -f "$root/backend/var/media/public/x/img.webp" ] && pass 'and before the media is touched' || fail 'media deleted after a failed backup'
assert_not_contains "$calls" 'console doctrine' 'no migration ran'
assert_not_contains "$calls" 'console app:seed' 'no seed ran'
assert_not_contains "$calls" 'console messenger' 'no queue command ran'
for bad in BACKUP_EMPTY BACKUP_BAD_MANIFEST BACKUP_NO_DB BACKUP_NO_MEDIA; do
  reset
  run env "$bad=1" "$root/bin/demo.sh" --set web-agency --fresh --native --yes
  assert_rc 1 "an incomplete backup ($bad) aborts"
  assert_eq "$(cat "$db")" junk "nothing is deleted ($bad)"
done
reset
run env BACKUP_RC=1 "$root/bin/demo.sh" --set web-agency --fresh --yes --environment production --force --native
assert_rc 1 'a failed backup aborts even with --force on production'
assert_eq "$(cat "$db")" junk 'and nothing is deleted'

reset
run env CONSOLE_FAIL=1 "$root/bin/demo.sh" --set web-agency --fresh --native --yes
assert_rc 1 'a console that does not work refuses before the backup'
assert_not_contains "$calls" 'backup' 'no backup ran'
assert_eq "$(cat "$db")" junk 'and the database is untouched'
[ -f "$root/backend/var/media/public/x/img.webp" ] && pass 'and the media is untouched' || fail 'media deleted'

# Even a folder with that name must not let the reserved blog demo reach the rebuild.
mkdir -p "$root/fixtures/project/demo"
printf '{}\n' > "$root/fixtures/project/demo/set.json"
reset
run "$root/bin/demo.sh" --set demo --fresh --no-activity --native --yes
assert_rc 1 'the reserved demo is refused even with confirmation'
assert_contains "$T_ERR" "The set name 'demo' is reserved" 'the name check stops the rebuild'
assert_eq "$(cat "$calls")" '' 'no console, backup or import ran'
assert_eq "$(cat "$db")" junk 'the original database remains'
[ -f "$root/backend/var/media/public/x/img.webp" ] && pass 'the original media remains' || fail 'media deleted for the reserved demo'
[ -f "$root/backend/var/mail/2026/11/outbox.eml" ] && pass 'the original mail remains' || fail 'mail deleted for the reserved demo'

reset
run "$root/bin/demo.sh" --set web-agency --fresh --native --yes --no-accounts --no-activity
assert_rc 0 'a fresh load can prepare for records'
assert_contains "$calls" 'fixtures --native web-agency --no-activity --force' 'the loader skips sample activity'
assert_eq "$(tr '\n' ' ' < "$db")" 'migrated seed demo ' 'the rebuild creates no role accounts'

reset
run "$root/bin/demo.sh" --set web-agency --fresh --native --yes
assert_rc 0 'a fresh native run succeeds'
assert_eq "$(grep -c '^console cache:pool:clear insights.dedupe ' "$calls")" 1 'fresh native clears visitor dedupe once'
dedupe_line=$(sed -n '/^console cache:pool:clear insights.dedupe /=' "$calls")
migrate_line=$(sed -n '/^console doctrine:migrations:migrate /=' "$calls")
if [ -n "$dedupe_line" ] && [ -n "$migrate_line" ] && [ "$dedupe_line" -lt "$migrate_line" ]; then
  pass 'fresh native clears visitor dedupe before migrations'
else
  fail 'fresh native clears visitor dedupe before migrations'
fi
assert_contains "$calls" 'console app:seed' 'fresh runs the base seed (including the sink mail account) before the demo import'
assert_contains "$calls" 'backup (db: junk)' 'the backup saw the old database'
assert_eq "$(tr '\n' ' ' < "$db")" 'migrated seed demo accounts ' 'only migrations, base seed, demo set and role accounts remain, in that order'
assert_eq "$(find "$root/backend/var/media" -mindepth 1 | wc -l | tr -d ' ')" 0 'the media storage is empty'
[ -f "$root/other/keep.txt" ] && pass 'files outside the media storage stay' || fail 'a file outside the media storage was deleted'
assert_contains "$calls" 'fixtures --native web-agency --force' 'the import is confirmed by --yes'
assert_contains "$calls" '--environment local-native' 'accounts are registered for local-native'
assert_contains "$T_OUT" 'BACKUP' 'the backup path is printed'

reset
run env DEDUPE_FAIL=1 "$root/bin/demo.sh" --set web-agency --fresh --native --yes
assert_rc 0 'fresh native continues when the visitor cache is unavailable'
assert_contains "$T_ERR" 'WARNING: Visitor cache could not be cleared' 'fresh native diagnoses the cache failure'
assert_eq "$(grep -c '^console cache:pool:clear insights.dedupe ' "$calls")" 1 'fresh native attempts the failed clear once'
assert_eq "$(tr '\n' ' ' < "$db")" 'migrated seed demo accounts ' 'fresh native finishes rebuilding after the cache failure'

reset
run "$root/bin/demo.sh" --set web-agency --fresh --yes --environment production --force --native
assert_rc 0 'production with --force runs after the backup'
assert_contains "$calls" 'backup' 'the backup ran first'
assert_not_contains "$calls" 'node ' 'no registry run on production'
assert_not_contains "$calls" 'app:staff:ensure' 'and no account without --with-accounts'

reset
run "$root/bin/demo.sh" --set web-agency --fresh --yes --environment production --force --with-accounts --native
assert_rc 0 'production with --with-accounts succeeds'
assert_contains "$T_OUT" "$DEMO_PW" 'the password is printed once to the terminal'
assert_eq "$(grep -c "$DEMO_PW" "$T_OUT")" 3 'once per role account, never repeated'
assert_not_contains "$calls" 'node ' 'the registry helper is not run'
[ ! -e "$T_DIR/registry.json" ] && pass 'nothing is written to the registry' || fail 'a registry file was written'
assert_contains "$calls" '--force-production' 'the explicit production flag reaches the account command'
assert_not_contains "$calls" "$DEMO_PW" 'passwords are in no log'
# only what the backup archives is deleted from the media storage; backups and other files next to it survive
reset
store="$T_DIR/store"; mkdir -p "$store/private/a" "$store/public/b" "$store/backups" "$store/other"
: > "$store/private/a/o" ; : > "$store/keep.txt"; : > "$store/other/f"
run env MEDIA_VOLUME_PATH="$store" BACKUP_DIR="$T_DIR/safe-backups" "$root/bin/demo.sh" --set web-agency --fresh --native --yes
assert_rc 0 'a fresh run with an own media folder succeeds'
[ ! -e "$store/private" ] && [ ! -e "$store/public" ] && pass 'private/ and public/ are deleted' || fail 'archived media folders remain'
[ -f "$store/keep.txt" ] && [ -d "$store/backups" ] && [ -f "$store/other/f" ] && pass 'everything else in that folder stays' || fail 'a file next to the media folders was deleted'
[ -e "$T_DIR/safe-backups/backup.tar.gz" ] && pass 'the verified backup stays' || fail 'the backup is gone'
[ ! -e "$root/backend/var/mail/2026" ] && pass 'the mail store is emptied together with the database' || fail 'mail files remain'
# the erasure logs outlive the rebuild (#2601): all four with their content, or none
mail="$root/backend/var/mail"
reset
rm "$db"
mkdir "$T_DIR/empty-media"
printf 'saved message\n' > "$mail/2026/11/outbox.eml"
run env MEDIA_VOLUME_PATH="$T_DIR/empty-media" BACKUP_RC=1 "$root/bin/demo.sh" --set web-agency --fresh --native --yes --no-accounts
assert_rc 1 'mail alone requires a successful backup'
assert_contains "$calls" 'backup (db: )' 'backup runs even without SQLite or media'
assert_contains "$mail/2026/11/outbox.eml" 'saved message' 'backup failure preserves the only message'
assert_not_contains "$calls" 'console doctrine' 'no rebuild after mail backup failure'

reset
rm "$db" "$mail/2026/11/outbox.eml"
run env MEDIA_VOLUME_PATH="$T_DIR/empty-media" BACKUP_RC=1 "$root/bin/demo.sh" --set web-agency --fresh --native --yes --no-accounts
assert_rc 0 'empty mail folders and a retained erasure log allow initial setup'
assert_not_contains "$calls" 'backup' 'no backup on an empty installation'

reset
for log in deletions newsletter-erasures newsletter-withdrawals account-erasures; do printf '%s-entry\n' "$log" > "$mail/$log.jsonl"; done
: > "$mail/.snapshot.lock"
: > "$mail/.withdrawals.lock"
run "$root/bin/demo.sh" --set web-agency --fresh --native --yes --no-accounts
assert_rc 0 'a site with all four privacy logs is rebuilt'
assert_contains "$T_OUT" 'except the erasure logs' 'the plan says that the logs stay'
assert_eq "$(cd "$mail" && find . -mindepth 1 | sort | tr '\n' ' ')" './account-erasures.jsonl ./deletions.jsonl ./newsletter-erasures.jsonl ./newsletter-withdrawals.jsonl ' 'only the four logs remain'
assert_eq "$(cat "$mail/account-erasures.jsonl" "$mail/deletions.jsonl" "$mail/newsletter-erasures.jsonl" "$mail/newsletter-withdrawals.jsonl" | tr '\n' ' ')" 'account-erasures-entry deletions-entry newsletter-erasures-entry newsletter-withdrawals-entry ' 'with their content'
reset
rm -f "$mail/"*.jsonl
run "$root/bin/demo.sh" --set web-agency --fresh --native --yes --no-accounts
assert_rc 0 'a site without an erasure log is rebuilt'
assert_eq "$(find "$mail" -mindepth 1 | wc -l | tr -d ' ')" 0 'and its mail store is empty'
reset
: > "$mail/account-erasures.jsonl"; : > "$mail/other-erasures.jsonl"
run "$root/bin/demo.sh" --set web-agency --fresh --native --yes --no-accounts
assert_rc 1 'an unknown file beside the logs is still refused'
assert_contains "$T_ERR" 'nothing was deleted' 'with the reason'
[ -f "$mail/account-erasures.jsonl" ] && [ -f "$mail/2026/11/outbox.eml" ] && assert_eq "$(cat "$db")" junk 'and nothing was deleted' || fail 'something was deleted'
# every unknown entry is judged whole, never split at blanks or line breaks and never expanded, and it survives (#2601)
refused() { # $1: what; $2: entry below the mail store that must survive
  run "$root/bin/demo.sh" --set web-agency --fresh --native --yes --no-accounts
  assert_rc 1 "$1 is refused"
  assert_contains "$T_ERR" 'nothing was deleted' "with the reason ($1)"
  { [ -e "$mail/$2" ] || [ -L "$mail/$2" ]; } && [ -f "$mail/2026/11/outbox.eml" ] && assert_eq "$(cat "$db")" junk "and nothing was deleted ($1)" || fail "something was deleted ($1)"
}
fresh_mail() { rm -rf "$mail"; reset; }
for entry in 'account-erasures.jsonl deletions.jsonl' $'deletions.jsonl\naccount-erasures.jsonl' '2026 deletions.jsonl' -rf -delete '*' '*.jsonl' '202?' '[0-9][0-9][0-9][0-9]' .hidden; do
  fresh_mail; : > "$mail/$entry"; refused "the file $(printf '%q' "$entry")" "$entry"
done
for entry in stray account-erasures.jsonl .gitkeep $'2025\n2024' 2026/'10 11' 2026/.hidden 2026/11.bak; do
  fresh_mail; mkdir "$mail/$entry"; refused "the folder $(printf '%q' "$entry")" "$entry"
done
for entry in 2025 2026/10 newsletter-erasures.jsonl; do
  fresh_mail; rm -f "$mail/$entry"
  case "$entry" in *.jsonl) target="$root/other/keep.txt" ;; *) target="$root/other" ;; esac
  ln -s "$target" "$mail/$entry"; refused "the link $entry" "$entry"
done
fresh_mail; : > "$mail/2025"; refused 'a file named like a year' 2025
fresh_mail; : > "$mail/2026/10"; refused 'a file named like a month' 2026/10
# a listing that fails refuses, even when it printed nothing
real_find=$(command -v find)
printf '#!/bin/bash\n[ "${FIND_FAIL_DEPTH:-}" != "" ] && [ "$1 $3" = "$FIND_FAIL_DIR/ $FIND_FAIL_DEPTH" ] && exit 1\nexec %q "$@"\n' "$real_find" > "$T_DIR/stubs/find"
chmod +x "$T_DIR/stubs/find"
for depth in 1 2; do
  fresh_mail
  export FIND_FAIL_DIR="$mail" FIND_FAIL_DEPTH=$depth
  refused "a mail store whose listing fails at depth $depth" deletions.jsonl
  unset FIND_FAIL_DIR FIND_FAIL_DEPTH
done
fresh_mail
rm "$db"
run env MEDIA_VOLUME_PATH="$T_DIR/empty-media" FIND_FAIL_DIR="$mail" FIND_FAIL_DEPTH=3 "$root/bin/demo.sh" --set web-agency --fresh --native --yes
assert_rc 1 'a failed message listing cannot establish an empty store'
assert_contains "$T_ERR" 'Cannot read the mail store' 'the listing failure stops the plan'
[ -f "$mail/2026/11/outbox.eml" ] && pass 'unreadable mail survives' || fail 'unreadable mail deleted'
rm "$T_DIR/stubs/find"
rm -rf "$mail"
# the backup folder, the archive or the mail store inside the media storage: refused before anything is deleted
for inner in backups mail; do
  reset
  store="$T_DIR/store2"; rm -rf "$store"; mkdir -p "$store/private" "$store/backups" "$store/mail/2026/11"; : > "$store/private/o"; : > "$store/mail/2026/11/m.eml"
  extra=(BACKUP_DIR="$store/backups"); [ "$inner" = mail ] && extra=(BACKUP_DIR="$T_DIR/safe-backups" MAIL_VOLUME_PATH="$store/mail")
  run env MEDIA_VOLUME_PATH="$store" "${extra[@]}" "$root/bin/demo.sh" --set web-agency --fresh --native --yes
  assert_rc 1 "a $inner folder inside the media storage is refused"
  assert_contains "$T_ERR" 'lies inside' 'with the reason'
  [ -f "$store/private/o" ] && [ -f "$store/mail/2026/11/m.eml" ] && assert_eq "$(cat "$db")" junk 'and nothing was deleted' || fail 'something was deleted'
done
reset
run "$root/bin/demo.sh" --set web-agency --fresh --yes --environment local-native
assert_rc 1 'local-native without --native is rejected'
assert_contains "$T_ERR" 'needs --native' 'with the reason'
# the mail store is emptied only when it is one: not the home folder, not the project root, nothing foreign inside
mkdir -p "$T_DIR/notmail"; : > "$T_DIR/notmail/notes.txt"
for bad in "$HOME" "$root" "$T_DIR/notmail"; do
  reset
  run env MAIL_VOLUME_PATH="$bad" "$root/bin/demo.sh" --set web-agency --fresh --native --yes
  assert_rc 1 "MAIL_VOLUME_PATH=${bad##*/} is refused"
  assert_contains "$T_ERR" 'nothing was deleted' 'with the reason'
  assert_eq "$(cat "$db")" junk 'the database stays'
  [ -f "$root/backend/var/media/public/x/img.webp" ] && [ -f "$root/other/keep.txt" ] && pass 'and no file was deleted' || fail 'a file was deleted'
done
[ -f "$T_DIR/notmail/notes.txt" ] && [ -d "$root/bin" ] && pass 'the foreign folders are intact' || fail 'a foreign folder was changed'
reset
run env APP_CONTENT_MODEL=v4 "$root/bin/demo.sh" --set web-agency --fresh --native --yes --no-accounts
assert_rc 0 'a native v4 fresh load keeps the model selection through rebuild and import'
assert_contains "$calls" 'console cache:clear --no-warmup' 'the empty schema is not warmed before migration'
clear_line=$(sed -n '/console cache:clear/=' "$calls")
migrate_line=$(sed -n '/console doctrine:migrations:migrate/=' "$calls")
warm_line=$(sed -n '/console cache:warmup/=' "$calls")
[ "$clear_line" -lt "$migrate_line" ] && [ "$migrate_line" -lt "$warm_line" ] && pass 'clear, migration and warmup run in schema order' || fail 'cache and migration order changed'
reset
mkdir -p "$root/var"
printf '123|managed-worker\n' > "$root/var/dev-native.pid"
run "$root/bin/demo.sh" --set web-agency --fresh --native --yes --no-accounts
assert_rc 1 'a running native worker is refused before a database wipe'
assert_contains "$T_ERR" 'make dev-native-stop' 'the native restart procedure is explicit'
assert_eq "$(cat "$db")" junk 'a managed worker keeps its database until stopped'
assert_eq "$(cat "$calls")" '' 'worker refusal writes nothing'
rm "$root/var/dev-native.pid"
reset
mkdir "$root/releases"
: > "$root/config"
cat > "$T_DIR/stubs/flock" <<'STUB'
#!/bin/bash
[ -z "${CREATE_DB:-}" ] || echo appeared > "$DEMO_DB"
exec python3 -c 'import fcntl; fcntl.flock(5, fcntl.LOCK_EX | fcntl.LOCK_NB)'
STUB
chmod +x "$T_DIR/stubs/flock"
export DOCKER_ENV_FILE="$root/config"
CHECK_RESET=$(cd "$root" && pwd -P)
export CHECK_RESET
native_reset=("$root/bin/demo-fresh.sh" --native --environment local-native --yes)
run "${native_reset[@]}"
assert_rc 0 'native backup inherits the lock and competing opens fail through seed'
assert_contains "$db" seed 'native rebuild finished under lock'
rm -f "$db"
run env CREATE_DB=1 BACKUP_RC=1 "${native_reset[@]}"
assert_rc 1 'a database created during the wait needs a successful backup'
assert_eq "$(cat "$db")" appeared 'the newly created database survives backup failure'
mkdir "$root/.fixture-running"
run "${native_reset[@]}"
assert_rc 1 'an unresolved Docker writer blocks the native reset'
assert_eq "$(cat "$db")" appeared 'no native wipe during recovery'
finish
