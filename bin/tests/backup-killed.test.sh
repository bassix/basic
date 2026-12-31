#!/bin/bash
# A backup that is killed at any step (#2602): power failure, restart of the server, SIGKILL. The next one removes what it left and succeeds; only
# what belongs to this project goes, because stacks may share the directory. Each command of the script counts as one step.
set -u
. "$(dirname "$0")/lib.sh"
. "$(dirname "$0")/fixtures/storage-objects.sh"

# A stand-in for every tool that writes or takes time: it counts, and at the wanted step the whole group of the backup dies.
for tool in tar jq mktemp mkdir chmod ln sort du df sha256sum shasum find cmp; do
  real=$(PATH=${PATH#*:} command -v "$tool") || continue
  printf '#!/bin/bash\necho %s >> "$OBJ/steps"\n[ "${KILL_AT:-0}" = 0 ] || [ "$(wc -l < "$OBJ/steps" | tr -d " ")" -lt "$KILL_AT" ] || kill -9 0\nexec %q "$@"\n' "$tool" "$real" > "$OBJ/stubs/$tool"
  chmod +x "$OBJ/stubs/$tool"
done
hidden() { find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -name '.*' ! -name '.retention.objects' ! -name '.lock.objects.*' 2>/dev/null | sed 's|.*/||' | sort | tr '\n' ' '; }
killed_backup() { # $1 step; the backup runs in a group of its own
  : > "$OBJ/steps"
  KILL_AT=$1 perl -e 'my $p = fork; if (!$p) { setpgrp; exec @ARGV; } waitpid $p, 0; exit(($? & 127) ? 137 : $? >> 8)' "$T_ROOT/bin/backup.sh" --db mariadb > "$OBJ/killed.out" 2>&1
}
reset live; mkdir -p -m 700 "$BACKUP_DIR"; : > "$OBJ/steps"; KILL_AT=0 backup
assert_rc 0 'control: without a kill the backup succeeds'
steps=$(wc -l < "$OBJ/steps" | tr -d ' ')
[ "$steps" -gt 25 ] && pass "a backup has $steps steps" || fail "only $steps steps are counted"
gaps='' left=0
for ((step = 1; step <= steps; step++)); do
  reset live; mkdir -p -m 700 "$BACKUP_DIR"
  # Another stack in the same directory works right now, and a name that only begins like ours belongs to nobody we know.
  mkdir "$BACKUP_DIR/.work.objects.dev.AbCdEf" "$BACKUP_DIR/.work.other.AbCdEf"; : > "$BACKUP_DIR/.part.other.AbCdEf"
  killed_backup "$step"; [ "$?" = 137 ] || gaps="$gaps [step $step: not killed]"
  what="step $step, $(tail -n 1 "$OBJ/steps")"
  [ -z "$(hidden | tr ' ' '\n' | grep -E '^\.(work|part)\.objects\.[^.]*$')" ] || left=$((left + 1))
  [ -z "$(published)" ] || sleep 1 # killed after the publication: a second archive of the same second is refused
  : > "$OBJ/steps"; KILL_AT=0 backup
  [ "$T_RC" = 0 ] || gaps="$gaps [$what: the next backup fails: $(tail -n 1 "$T_ERR")]"
  [ "$(hidden)" = '.part.other.AbCdEf .work.objects.dev.AbCdEf .work.other.AbCdEf ' ] || gaps="$gaps [$what: $(hidden)]"
  [ "$(outside)" = "$before" ] || gaps="$gaps [$what: the outside changed]"
done
[ -z "$gaps" ] && pass "killed at each of $steps steps, the next backup succeeds and nothing hidden stays" || fail 'killed at each step' "$gaps"
[ "$left" -gt 15 ] && pass "control: $left of them had left something" || fail "control: only $left kills left something"
grep -qE '^backup: removed \.(work|part)\.objects\.[A-Za-z0-9]{6}, the rest of an interrupted backup$' "$T_OUT" || { reset live; killed_backup "$((steps / 2))"; KILL_AT=0 backup; }
assert_contains "$T_OUT" 'the rest of an interrupted backup' 'the log says what was removed'

# SQLite: its two copies, for the dump and for the check of it, lie beside the database. PHP removes them itself, but not when a signal ends it. Then the
# trap of the script does, and after KILL the next backup. Here each copy waits after it was written until the signal is there.
if "$OBJ_PHP" -r 'exit(class_exists("SQLite3") ? 0 : 1);'; then
  mkdir "$OBJ/data" "$OBJ/slow"
  for base in app.sqlite 'my db.sqlite' -db.sqlite; do
    "$OBJ_PHP" -r '$d = new SQLite3($argv[1]); $d->exec("CREATE TABLE doctrine_migration_versions(version TEXT); INSERT INTO doctrine_migration_versions VALUES (\"V1\"); CREATE TABLE contact_deletion(id INT)");' "$OBJ/data/$base"
  done
  mkdir "$OBJ/data/.backup-0123456789abcdef"; echo mine > "$OBJ/data/.backup-0123456789abcdef/canary"
  cat > "$OBJ/slow/php" <<'SH'
#!/bin/bash
if [ "$1" = -r ]; then
  wait='touch(getenv("OBJ")."/copied");for($w=0;$w<600&&!file_exists(getenv("OBJ")."/go");$w++)usleep(100000);' code=$2
  # COPY=taken: between the look of this backup and its own mkdir another one has begun in the place and was killed, so no lock is on it.
  [ "$COPY" != taken ] || case "$code" in *'readfile($t);'*) mkdir -m 700 "$4"; echo other > "$4/snapshot" ;; esac
  [ "$COPY" != snapshot ] || code=${code/readfile(\$t);/"$wait"readfile(\$t);}
  [ "$COPY" != verify ] || code=${code/\$r=\$d->querySingle(\"PRAGMA/"$wait"\$r=\$d->querySingle(\"PRAGMA}
  shift 2; exec "$OBJ_PHP" -r "$code" "$@"
fi
exec "$OBJ/stubs/php" "$@"
SH
  chmod +x "$OBJ/slow/php"
  copies() { find "$OBJ/data" -name snapshot -type f | wc -l | tr -d ' '; }
  gaps='' cases=0
  for runtime in '' --runtime; do for copy in snapshot verify; do for signal in TERM INT HUP KILL; do
    cases=$((cases + 1)); base=app.sqlite; [ "$signal" != KILL ] || { base='my db.sqlite'; [ "$copy" = snapshot ] || base=-db.sqlite; }; row="$runtime $copy, $signal, $base"
    reset live; mkdir -p -m 700 "$BACKUP_DIR"; [ ! -e "$OBJ/copied" ] || mv "$OBJ/copied" "$OBJ/copied.before"
    APP_NAME=objects COPY=$copy PATH="$OBJ/slow:$PATH" BACKUP_SQLITE_FILE="$OBJ/data/$base" perl -e '$SIG{$_} = "DEFAULT" for qw(INT HUP TERM); setpgrp; exec @ARGV' "$T_ROOT/bin/backup.sh" --db sqlite $runtime > "$OBJ/killed.out" 2>&1 & group=$!
    for _ in $(seq 1 200); do [ ! -e "$OBJ/copied" ] || break; sleep 0.1; done
    [ -e "$OBJ/copied" ] && [ "$(copies)" = 1 ] || gaps="$gaps [$row: control: the copy was never written: $(tail -n 1 "$OBJ/killed.out")]"
    kill -s "$signal" -- "-$group"; wait "$group" 2>/dev/null
    [ "$signal" = KILL ] && left=1 || left=0
    [ "$(copies)" = "$left" ] || gaps="$gaps [$row: $(copies) copies stay, not $left: $(tail -n 1 "$OBJ/killed.out")]"
    APP_NAME=objects BACKUP_SQLITE_FILE="$OBJ/data/$base" run "$T_ROOT/bin/backup.sh" --db sqlite $runtime
    [ "$T_RC $(copies)" = '0 0' ] && [ -n "$(published)" ] || gaps="$gaps [$row: the next backup: $T_RC, $(copies) copies stay: $(tail -n 1 "$T_ERR")]"
    [ "$left" = 0 ] || grep -qF "backup: removed .$base.basic-backup, a copy of the database" "$T_OUT" || gaps="$gaps [$row: the next backup does not say that it has removed the copy]"
  done; done; done
  # Two backups of one database whose media lie elsewhere do not share their locks. The copy of the one that works is no rest.
  forget() { local file; for file in copied go; do [ ! -e "$OBJ/$file" ] || mv "$OBJ/$file" "$OBJ/$file.before"; done; }
  for copy in snapshot verify; do
    reset live; mkdir -p -m 700 "$BACKUP_DIR" "$OBJ/second"; forget
    COPY=$copy PATH="$OBJ/slow:$PATH" BACKUP_SQLITE_FILE="$OBJ/data/app.sqlite" "$T_ROOT/bin/backup.sh" --db sqlite > "$OBJ/first.out" 2>&1 & first=$!
    for _ in $(seq 1 200); do [ ! -e "$OBJ/copied" ] || break; sleep 0.1; done
    BACKUP_DIR="$OBJ/second" BACKUP_SQLITE_FILE="$OBJ/data/app.sqlite" run "$T_ROOT/bin/backup.sh" --db sqlite
    [ "$T_RC $(copies)" = '1 1' ] && [ -z "$(ls "$OBJ/second")" ] && grep -q '^backup: another backup of this database is working in ' "$T_ERR" || gaps="$gaps [beside a running $copy: $T_RC, $(copies) copies: $(tail -n 1 "$T_ERR")]"
    touch "$OBJ/go"; wait "$first" && [ -n "$(published)" ] && [ "$(copies)" = 0 ] || gaps="$gaps [the running one ($copy) is disturbed: $(tail -n 1 "$OBJ/first.out")]"
  done
  reset live; mkdir -p -m 700 "$BACKUP_DIR"
  COPY=taken PATH="$OBJ/slow:$PATH" BACKUP_SQLITE_FILE="$OBJ/data/app.sqlite" run "$T_ROOT/bin/backup.sh" --db sqlite
  [ "$T_RC $(copies)" = '1 1' ] && [ -z "$(published)" ] || gaps="$gaps [the place is taken after the look: $T_RC, $(copies) copies: the trap has removed what this backup never made]"
  BACKUP_SQLITE_FILE="$OBJ/data/app.sqlite" run "$T_ROOT/bin/backup.sh" --db sqlite
  [ "$T_RC $(copies)" = '0 0' ] || gaps="$gaps [and afterwards: $T_RC, $(copies) copies: $(tail -n 1 "$T_ERR")]"
  [ "$(ls -A "$OBJ/data" | LC_ALL=C sort | tr '\n' ' ')" = '-db.sqlite .backup-0123456789abcdef app.sqlite my db.sqlite ' ] && [ -s "$OBJ/data/.backup-0123456789abcdef/canary" ] || gaps="$gaps [beside the databases lies now: $(ls -A "$OBJ/data")]"
  [ -z "$gaps" ] && pass "SQLite: of $cases ended backups the trap removes the copy beside the database, after KILL the next backup does; the copy of a running one, one that this backup has not made, and a foreign folder stay" || fail 'SQLite: the copies beside the database' "$gaps"
else
  echo '  SKIP the copies of a SQLite database: PHP has no SQLite3 here'
fi

# Before both locks are held there are only the pipes of the locks. They hold no data, and another backup may be waiting with its own.
reset live; mkdir -p -m 700 "$BACKUP_DIR"; mkdir "$BACKUP_DIR/.lock.objects.waits1" "$BACKUP_DIR/.lock.objects.killed" "$BACKUP_DIR/.lock.other.killed"
touch -t 202601010000 "$BACKUP_DIR/.lock.objects.killed" "$BACKUP_DIR/.lock.other.killed"; backup
assert_eq '.lock.objects.waits1 .lock.other.killed ' "$(find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -name '.lock.*' | sed 's|.*/||' | sort | tr '\n' ' ')" 'old pipes of this project go, those of a waiting backup stay'

# Files of an older release have no name of a project. They are named when the room does not suffice, and stay.
reset live; mkdir -p -m 700 "$BACKUP_DIR"; mkdir "$BACKUP_DIR/.work.a1B2c3"
printf '#!/bin/bash\necho "Filesystem 1024-blocks Used Available Capacity Mounted"; echo "disk 1000 900 100 90%% /"\n' > "$OBJ/stubs/df"
backup
assert_rc 1 'a backup without room stops'
assert_contains "$T_ERR" 'an interrupted backup may have left .work.a1B2c3' 'and names what an older release has left'
[ -d "$BACKUP_DIR/.work.a1B2c3" ] && pass 'which stays, because nobody knows whose it is' || fail 'it was removed'
finish
