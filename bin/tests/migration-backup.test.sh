#!/bin/bash
# Hold the dump client after the snapshot until Compose changes the live version (#2982).
set -u
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/tests/fixtures/backup.sh"
mv "$T_DIR/stubs/docker" "$T_DIR/stubs/daemon"
cat > "$T_DIR/stubs/docker" <<'SH'
#!/bin/bash
barrier() {
  touch "$race/$1"
  for i in {1..300}; do
    [ ! -e "$race/$2" ] || return 0
    sleep 0.05
  done
  exit 91
}
case "$1" in
  ps) [ ! -e "$race/workers" ] || cat "$race/workers"; exit 0 ;;
  info) echo "$race"; exit 0 ;;
  update) echo "$2" >> "$STUB_CALLS"; exit 0 ;;
  stop) [ "${fail_step:-}" != stop ] || exit 1; : > "$race/workers"; echo stopped >> "$STUB_CALLS"; exit 0 ;;
  start) printf '%s running\n' "${@:2}" > "$race/workers"; echo started >> "$STUB_CALLS"; exit 0 ;;
esac
case "$*" in
  'compose '*doctrine:migrations:migrate*)
    if [ "$DB" = sqlite ] && [ -s "$race/workers" ]; then exit 90; fi
    if [ "${fail_step:-}" = signal ]; then kill -TERM "$PPID"; exit 0; fi
    echo migrate >> "$STUB_CALLS"
    [ "${fail_step:-}" != migration ] || exit 23
    barrier migrating proceed
    if [ -n "${real_sqlite:-}" ]; then
      php -r '(new SQLite3($argv[1]))->exec("INSERT INTO doctrine_migration_versions VALUES (\x27Version2\x27)");' "$real_sqlite" || exit 1
    fi
    echo 2 > "$race/version"
    touch "$race/changed"; exit 0 ;;
  'compose '*messenger:setup-transports*)
    if [ "$DB" = sqlite ] && [ -s "$race/workers" ]; then exit 90; fi
    [ "${fail_step:-}" != setup ] || exit 24
    barrier setup finish; exit 0 ;;
  exec*'bash bin/backup.sh --runtime --db sqlite'*)
    [ ! -s "$race/workers" ] || exit 90
    [ "${fail_step:-}" != backup ] || exit 125
    exec daemon "$@" ;;
  *mariadb-dump*|*pg_dump*|*'->backup('*)
    version=$(cat "$race/version")
    case "$DB" in
      mariadb) printf -- '-- MariaDB dump\n%s\tVersion%s\n-- Dump completed\n' "$version" "$version" ;;
      postgres) printf 'PGDMP\n%s\tVersion%s\n' "$version" "$version" ;;
      sqlite) printf 'SQLite format 3\n%s\tVersion%s\n' "$version" "$version" ;;
    esac
    [ -z "${hold_runtime:-}" ] || barrier dumping release
    [ -z "${external_change:-}" ] || echo 2 > "$race/version"
    [ ! -e "$race/migrating" ] || barrier proceed changed
    exit 0 ;;
  *'MAX(version)'*)
    version=$(cat "$race/version")
    printf '%s\tVersion%s\n' "$version" "$version"; exit 0 ;;
esac
exec daemon "$@"
SH
chmod +x "$T_DIR/stubs/docker"
# Direct runtime clients use the same dump and version barriers.
for client in mariadb mariadb-dump pg_dump pg_restore psql; do
  cat > "$T_DIR/stubs/$client" <<'SH'
#!/bin/bash
exec docker "${0##*/}" "$@"
SH
  chmod +x "$T_DIR/stubs/$client"
done
export APP_NAME=bkptest DB_NAME=fixture
await_step() {
  local i
  for i in {1..300}; do
    [ ! -e "$race/$1" ] || return 0
    kill -0 "$migration" 2>/dev/null || break
    sleep 0.05
  done
  fail "$DB never reached $1" "$(cat "$race/log")"
  return 1
}
check_archive() {
  local archive=$1 actual manifest
  if [ -n "${BACKUP_SQLITE_FILE:-}" ]; then
    tar -xOzf "$archive" "$dump" > "$race/restored.sqlite"
    actual=$(php -r '$db=new SQLite3($argv[1],SQLITE3_OPEN_READONLY);
      $r=$db->querySingle("SELECT COUNT(*) AS c, MAX(version) AS v FROM doctrine_migration_versions",true);
      echo $r["c"],"\t",$r["v"];' "$race/restored.sqlite")
  else
    actual=$(tar -xOzf "$archive" "$dump" | sed -n '2p')
  fi
  manifest=$(tar -xOzf "$archive" manifest.json | jq -r '[.schema_version,.doctrine_migration] | @tsv')
  assert_eq "$2"$'\t'"Version$2" "$actual" "$DB snapshot in ${archive##*/}"
  assert_eq "$actual" "$manifest" "$DB restore compares count and latest version with the verified manifest"
}
unset BACKUP_SQLITE_FILE SQLITE_PATH real_sqlite
for DB in mariadb postgres sqlite; do
  export DB race="$T_DIR/$DB"
  mkdir "$race"
  echo 1 > "$race/version"
  case "$DB" in mariadb) dump=db/dump.sql ;; postgres) dump=db/dump.pgc ;; sqlite) dump=db/database.sqlite ;; esac
  # Use a real online snapshot when the host has PHP with SQLite. The tools
  # image without that extension still runs the Docker client case above.
  if [ "$DB" = sqlite ] && php -r 'exit(class_exists("SQLite3") ? 0 : 1);'; then
    export real_sqlite="$TEST_VOLUME/basic.sqlite"
    export BACKUP_SQLITE_FILE="$real_sqlite"
    php -r '(new SQLite3($argv[1]))->exec("CREATE TABLE doctrine_migration_versions(version TEXT);
      CREATE TABLE operators(id INTEGER); INSERT INTO operators VALUES(1);
      CREATE TABLE settings(id INTEGER, site_name TEXT); INSERT INTO settings VALUES(1, \x27Synthetic\x27);
      INSERT INTO doctrine_migration_versions VALUES (\x27Version1\x27);");' "$BACKUP_SQLITE_FILE"
    mv "$T_DIR/stubs/php" "$T_DIR/stubs/client"
    cat > "$T_DIR/stubs/php" <<'SH'
#!/bin/bash
case "$1" in
  *backup-schema.php) cat >/dev/null && echo complete; exit ;;
esac
case "$2" in
  *'->backup('*)
    client "$@" || exit 1
    if [ -n "${external_change:-}" ]; then
      client -r '(new SQLite3($argv[1]))->exec("INSERT INTO doctrine_migration_versions VALUES (\x27Version2\x27)");' "$BACKUP_SQLITE_FILE" || exit 1
    fi
    if [ -e "$race/migrating" ]; then
      touch "$race/proceed"
      for i in {1..300}; do
        [ ! -e "$race/changed" ] || exit 0
        sleep 0.05
      done
      exit 91
    fi
    exit 0 ;;
esac
exec client "$@"
SH
    chmod +x "$T_DIR/stubs/php"
  fi
  export BACKUP_DIR="$race/before"
  mode=dev
  if [ -n "${BACKUP_SQLITE_FILE:-}" ]; then mode=staging; fi
  env -u BACKUP_SQLITE_FILE DOCKER_MODE="$mode" "$T_ROOT/bin/db-migrate.sh" --db "$DB" > "$race/log" 2>&1 & migration=$!
  if await_step migrating; then
    check_archive "$(final_archive)" 1
    export BACKUP_DIR="$race/timer"
    run "$script" --db "$DB"
    if [ "$T_RC" = 0 ]; then check_archive "$(final_archive)" 1; fi
    assert_rc 1 "$DB refuses a concurrent backup during migration"
    assert_contains "$T_ERR" 'still running' "$DB refuses because the stack is locked"
    assert_eq 0 "$(archives)" "$DB publishes no racing archive"
    cp "$T_DIR/env" "$race/independent"
    run env DOCKER_LIST_ROOT="$T_DIR" DOCKER_ENV_FILE="$race/independent" "$script" --db "$DB"
    if [ "$T_RC" = 0 ]; then check_archive "$(final_archive)" 1; fi
    assert_rc 1 "$DB refuses a backup from a second environment directory"
    assert_contains "$T_ERR" 'still running' "$DB independent environment sees the same stack lock"
    assert_eq 0 "$(archives)" "$DB independent environment publishes nothing"
    if [ -n "${BACKUP_SQLITE_FILE:-}" ]; then
      run env DOCKER_LIST_ROOT="$T_DIR" "$script" --runtime --db sqlite
      assert_rc 1 'runtime stops before the SQLite snapshot during migration'
      assert_contains "$T_ERR" 'still running' 'runtime identifies the stack lock'
    fi
    touch "$race/proceed"
    if await_step setup; then
      export BACKUP_DIR="$race/transport"
      run "$script" --db "$DB"
      assert_rc 1 "$DB still refuses a backup during transport setup"
      if [ "$DB" != sqlite ] || [ -n "${BACKUP_SQLITE_FILE:-}" ]; then
        run env DOCKER_LIST_ROOT="$T_DIR" "$script" --runtime --db "$DB"
        assert_rc 1 "$DB runtime refuses while transport setup holds the same migration version"
        assert_contains "$T_ERR" 'still running' "$DB runtime sees the migration lock"
        printf '%064d\n' 0 > "$race/forged"
        run env DOCKER_LIST_ROOT="$T_DIR" "$script" --runtime --db "$DB" --migration-owner-stdin < "$race/forged"
        assert_rc 1 'a forged proof cannot reuse the migration lock'
        assert_eq 0 "$(archives)" 'runtime publishes nothing during transport setup'
      fi
    fi
  fi
  touch "$race/finish"
  wait "$migration"; assert_eq 0 $? "$DB migration and child backup finish"
  [ ! -e "$TEST_VOLUME/.migration-owner" ] && pass "$DB cleared migration ownership" || fail "$DB left the migration owner"
  export BACKUP_DIR="$race/after"
  run "$script" --db "$DB"
  assert_rc 0 "$DB releases the lock"
  [ "$T_RC" != 0 ] || check_archive "$(final_archive)" 2
  if [ "$DB" = postgres ]; then
    # In the opposite order, the runtime shell must still hold the shared
    # descriptor after the PHP process that acquired it has returned.
    export BACKUP_DIR="$race/first"
    hold_runtime=1 DOCKER_LIST_ROOT="$T_DIR" "$script" --runtime --db postgres > "$race/log" 2>&1 & migration=$!
    if await_step dumping; then
      run "$T_ROOT/bin/db-migrate.sh" --db postgres
      assert_rc 1 'a migration cannot start inside a runtime dump'
      assert_contains "$T_ERR" 'Cannot lock the stack data volume' 'the runtime retains its shared lock'
    fi
    touch "$race/release"
    wait "$migration"; assert_eq 0 $? 'the runtime backup finishes after refusing migration'
    check_archive "$(final_archive)" 2
  fi
  # An external writer bypasses the stack lock. Change the version after
  # the snapshot, independently for each client.
  for client in host runtime; do
    if [ "$client" = runtime ] && [ "$DB" = sqlite ] && [ -z "${BACKUP_SQLITE_FILE:-}" ]; then continue; fi
    export BACKUP_DIR="$race/$client" external_change=1
    echo 1 > "$race/version"
    if [ -n "${BACKUP_SQLITE_FILE:-}" ]; then
      php -r '(new SQLite3($argv[1]))->exec("DELETE FROM doctrine_migration_versions WHERE version=\x27Version2\x27");' "$BACKUP_SQLITE_FILE"
    fi
    if [ "$client" = runtime ]; then
      run env DOCKER_LIST_ROOT="$T_DIR" "$script" --runtime --db "$DB"
    else
      run "$script" --db "$DB"
    fi
    if [ "$T_RC" = 0 ]; then check_archive "$(final_archive)" 1; fi
    assert_rc 1 "$client refuses a migration across the $DB snapshot"
    assert_contains "$T_ERR" 'migration state changed' "$client identifies the concurrent migration"
    assert_eq 0 "$(archives)" "$client publishes no inconsistent archive"
    unset external_change
  done
done

# A flag alone, a descriptor for another stack and an independent open of the
# right stack do not confer ownership. A symlink must resolve to the same stack.
unset BACKUP_SQLITE_FILE
export DOCKER_MODE=staging DB=mariadb race="$T_DIR/failure"
mkdir "$race" "$race/releases"
cp "$T_DIR/env" "$race/settings"
ln -s "$race/settings" "$T_DIR/alias"
export DOCKER_ENV_FILE="$T_DIR/alias"
printf 'bkptest_worker running\nbkptest_media-worker running\n' > "$race/workers"
cp "$race/workers" "$race/expected"
# Use the kernel lock on macOS too. Refuse contention immediately in this test.
cat > "$T_DIR/stubs/flock" <<'SH'
#!/bin/bash
exec python3 -c 'import fcntl; fcntl.flock(5, fcntl.LOCK_EX | fcntl.LOCK_NB)' 2>/dev/null
SH
chmod +x "$T_DIR/stubs/flock"
: > "$race/.work-lock"
run env MIGRATION_STACK_LOCK="$race" "$script" --container 5<&-
assert_rc 1 'missing inherited descriptor stops the backup'
run env MIGRATION_STACK_LOCK="$race" "$script" --container 5< "$race/settings"
assert_rc 1 'an unrelated descriptor cannot stand for the stack lock'
exec 5< "$race/.work-lock"
flock -n 5 || fail 'control acquires the deployed lock'
run env MIGRATION_STACK_LOCK="$race" "$script" --container 5< "$race/.work-lock"
assert_rc 1 'a separately opened descriptor cannot pass the held lock'
exec 5<&-
touch "$race/proceed"
cat > "$T_DIR/stubs/sync" <<'SH'
#!/bin/bash
[ "$*" = "-f $race" ] || exit 1
echo flushed >> "$STUB_CALLS"
SH
chmod +x "$T_DIR/stubs/sync"
# A dead process can leave its digest. It conveys no ownership and the next
# migration replaces it while holding the exclusive volume lock.
printf '%064d' 0 > "$TEST_VOLUME/.migration-owner"
for fail_step in backup migration setup; do
  : > "$STUB_CALLS"
  status=
  case "$fail_step" in backup) status=125; expected=125 ;; migration) expected=23 ;; setup) expected=24 ;; esac
  run env fail_step="$fail_step" STUB_EXEC_RC="$status" "$T_ROOT/bin/db-migrate.sh" --db mariadb
  assert_rc "$expected" "$fail_step failure propagates"
  assert_contains "$STUB_CALLS" stopped "$fail_step fixture paused the workers"
  order=$'--restart=always\nflushed\nstopped\nbackup\nstarted\n--restart=unless-stopped'
  [ "$fail_step" = backup ] || order+=$'\nmigrate'
  assert_eq "$order" "$(awk '/^docker exec .*bash bin\/backup.sh --runtime/ {print "backup"}
    /^--restart=|^(flushed|stopped|started|migrate)$/ {print}' "$STUB_CALLS")" "$fail_step preserves worker recovery order"
  cmp -s "$race/expected" "$race/workers" && pass "$fail_step restores both workers" || fail "$fail_step left workers stopped"
  if [ "$fail_step" != backup ]; then
    run "$script" --container
    assert_rc 1 "$fail_step leaves the recovery guard in place"
    assert_contains "$T_ERR" .fixture-running 'a lost client needs operator verification'
    rmdir "$race/.fixture-running" || fail 'missing recovery guard'
  fi
  run "$script" --container
  assert_rc 0 "$fail_step failure releases the deployed lock"
  run php -r 'exit(flock(fopen($argv[1],"r"),LOCK_EX|LOCK_NB) && !file_exists($argv[1]."/.migration-owner") ? 0 : 1);' "$TEST_VOLUME"
  assert_rc 0 "$fail_step failure frees the data volume and clears the owner"
done
# Each case must work even when all backups share the same second.
export DB=sqlite STUB_FIXED_STAMP=20261230T171317Z
printf '#!/bin/bash\nexit 0\n' > "$T_DIR/stubs/sync"
touch "$race/finish"
for step in success stop backup migration setup signal closed; do
  export BACKUP_DIR="$race/sqlite-$step"
  mkdir -m 700 "$BACKUP_DIR" || exit 1
  printf 'bkptest_worker running\n' > "$race/workers"
  [ "$step" != success ] || cp "$race/expected" "$race/workers"
  cp "$race/workers" "$race/before-workers"
  expected=0
  case "$step" in
    stop) expected=1 ;;
    backup) expected=125 ;;
    migration) expected=23 ;;
    setup) expected=24 ;;
    signal) expected=130 ;;
    closed) touch "$race/.deploy-maintenance"; : > "$race/before-workers" ;;
  esac
  run env fail_step="$step" "$T_ROOT/bin/db-migrate.sh" --db sqlite
  assert_rc "$expected" "SQLite workers stay paused through transports ($step)"
  cmp -s "$race/before-workers" "$race/workers" && pass "SQLite resume $step" || fail "SQLite resume $step"
  [ ! -d "$race/.fixture-running" ] || rmdir "$race/.fixture-running"
done
finish
