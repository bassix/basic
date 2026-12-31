#!/bin/bash
# The workers of a stack stand still during a backup (#2095) and run again afterwards: after a success, after a failure, and when the script
# was killed without a chance to clean up. bin/backup.sh --container is the caller; the one in a deployment is in deploy.test.sh. Stubs only.
set -u
. "$(dirname "$0")/lib.sh"
mkdir -p "$T_DIR/stubs"
printf 'APP_NAME=acme-prod\nDB=mariadb\n' > "$T_DIR/env"
state="$T_DIR/running"
# The daemon: which containers run is a file, so the test sees what a kill leaves behind.
cat > "$T_DIR/stubs/docker" <<SH
#!/bin/bash
printf '%s\n' "\$*" >> "$T_DIR/calls"
case "\$1" in
  info) echo "\${STUB_DOCKER_ROOT:-$T_DIR}" ;;
  ps) case "\$*" in
    'ps -a --filter label=com.docker.compose.project=acme-prod --format {{.Names}}') printf '%s\n' acme-prod_worker acme-prod_php acme-prod_media-worker ;;
    'ps -a --filter label=com.docker.compose.project=acme-prod --format {{.Names}} {{.State}}') sed "s/\$/ \${STUB_STATE:-running}/" "$state"; echo 'acme-prod_old-worker exited' ;; esac ;;
  update)
    [ "\$2" != "--restart=\${STUB_REFUSE:-none}" ] || exit 1
    shift; policy=\$1; shift
    printf '%s\n' "\$policy \$*" > "$T_DIR/policy" ;;
  stop) cp "$T_DIR/policy" "$T_DIR/at-stop"; shift 3; for name in "\$@"; do grep -vx "\$name" "$state" > "$state.next"; mv "$state.next" "$state"; done ;;
  start) [ "\${STUB_START_FAIL:-0}" = 0 ] || exit 1; shift; printf '%s\n' "\$@" >> "$state" ;;
  exec) grep -x 'acme-prod_\(media-\)\{0,1\}worker' "$state" > "$T_DIR/during"
    [ "\${STUB_KILL:-0}" = 0 ] || { kill -9 "\$PPID"; exit 1; }
    [ "\${STUB_FORWARD:-0}" = 0 ] || cat > /dev/null # -i forwards all of the input
    [ "\${STUB_RC:-0}" != 0 ] || [ "\${STUB_SILENT:-0}" = 1 ] || echo 'backup: wrote /x/acme-prod-backup-20270115T031500Z-mariadb.tar.gz (1 bytes, 1 files, migration none)'
    exit "\${STUB_RC:-0}" ;;
esac
SH
cat > "$T_DIR/stubs/sync" <<SH
#!/bin/bash
if [ -n "\${STUB_DOCKER_ROOT:-}" ]; then
  [ "\$#" = 0 ] || exit 1
else
  [ "\$*" = "-f $T_DIR" ] || exit 1
fi
[ "\${STUB_SYNC_FAIL:-0}" = 0 ] || exit 1
echo flushed >> "$T_DIR/calls"
SH
chmod +x "$T_DIR/stubs/docker" "$T_DIR/stubs/sync"
export PATH="$T_DIR/stubs:$PATH" DOCKER_ENV_FILE="$T_DIR/env"
fresh() { : > "$T_DIR/calls"; : > "$T_DIR/policy"; : > "$T_DIR/at-stop"; printf 'acme-prod_%s\n' php worker nginx media-worker > "$state"; }
workers() { grep worker "$state" | sort | paste -sd' ' -; }
both='acme-prod_media-worker acme-prod_worker'

fresh
run "$T_ROOT/bin/backup.sh" --container
assert_rc 0 'a backup succeeds'
fresh; STUB_SILENT=1 run "$T_ROOT/bin/backup.sh" --container
assert_rc 1 'an end without an error that names no archive is no backup'
assert_contains "$T_ERR" 'reports no error and names no archive' 'and the caller learns it'
fresh; run "$T_ROOT/bin/backup.sh" --container
assert_eq '' "$(cat "$T_DIR/during")" 'no worker runs while the files are copied'
assert_contains "$T_DIR/calls" 'stop -t 60 acme-prod_worker acme-prod_media-worker' 'a worker may finish what it works on'
assert_eq "$both" "$(workers)" 'both run again afterwards'
assert_contains "$state" acme-prod_nginx 'nothing else is stopped'
assert_eq '--restart=always acme-prod_worker acme-prod_media-worker' "$(cat "$T_DIR/at-stop")" 'Docker knows which workers to start after a power cut before either stops'
assert_eq '--restart=unless-stopped acme-prod_worker acme-prod_media-worker' "$(cat "$T_DIR/policy")" 'after the backup ordinary stops count again'
assert_eq $'update\nflushed\nstop' "$(awk '/^update --restart=always|^flushed$|^stop / {print $1}' "$T_DIR/calls")" 'the recovery policy reaches disk before the stop'
private_root="$T_DIR/docker"
mkdir -m 000 "$private_root"
# Root can read mode 000. Model an inaccessible path with a missing child in that case.
if [ -r "$private_root" ]; then private_root="$private_root/hidden"; fi
fresh; STUB_DOCKER_ROOT="$private_root" run "$T_ROOT/bin/backup.sh" --container
assert_rc 0 'a Docker group member can back up without read access to Docker storage'
assert_eq $'update\nflushed\nstop' "$(awk '/^update --restart=always|^flushed$|^stop / {print $1}' "$T_DIR/calls")" 'plain sync completes before either worker stops'
fresh; STUB_DOCKER_ROOT="$private_root" STUB_SYNC_FAIL=1 run "$T_ROOT/bin/backup.sh" --container
assert_rc 1 'a failed plain sync aborts the backup'
assert_not_contains "$T_DIR/calls" 'stop -t' 'no worker stops after a failed plain sync'
fresh; STUB_SYNC_FAIL=1 run "$T_ROOT/bin/backup.sh" --container
assert_rc 1 'a failed recovery flush aborts the backup'
assert_not_contains "$T_DIR/calls" 'stop -t' 'no worker stops without durable recovery'
fresh; STUB_REFUSE=always run "$T_ROOT/bin/backup.sh" --container
assert_rc 1 'a refused power cut recovery stops the backup'
assert_not_contains "$T_DIR/calls" 'stop -t' 'no worker is left without recovery'
fresh; STUB_REFUSE=unless-stopped run "$T_ROOT/bin/backup.sh" --container
assert_rc 1 'a failed policy reset reaches the caller'
assert_contains "$T_ERR" 'docker update --restart=unless-stopped acme-prod_worker acme-prod_media-worker' 'the operator gets the repair command'
assert_eq "$both" "$(workers)" 'a refused reset does not leave workers down'
# The transition from backup to maintenance must survive even on another file system.
. "$T_ROOT/bin/lib/fs-probe.sh"
. "$T_ROOT/bin/lib/worker-pause.sh"
sync() {
  [ "$*" = "-f $T_DIR" ] && [ "${refuse_sync:-0}" = 0 ] || return 1
  cp "$T_DIR/policy" "$T_DIR/durable"
}
fresh
workers_pause acme-prod
workers_persist_stop acme-prod && pass 'a migration can keep the workers stopped' || fail 'cannot persist the stop'
workers_stay_stopped
assert_eq '--restart=unless-stopped acme-prod_worker acme-prod_media-worker' "$(cat "$T_DIR/durable")" 'the policy of both exited workers is flushed on the Docker disk'
assert_eq '' "$(workers)" 'neither old worker starts at the transition'
if refuse_sync=1 workers_persist_stop acme-prod 2>/dev/null; then fail 'a lost write allowed migration'; else pass 'a failed flush blocks migration'; fi
# A failed stop flush must also clear the page state tracked by the deployment (#2757).
fresh
(
  . <(sed -n '/^maintenance_start()/,/^}/p' "$T_ROOT/bin/deploy-host.sh")
  maintenance_mark=/data/maintenance/on marked=0
  page_known() { echo yes; }
  maintenance_can_end() { :; }
  write_note() { :; }
  maintenance_note_value() { :; }
  maintenance_page() { marked=1; refuse_sync=1; }
  dc() { [ "$*" = "exec -T caddy rm -f $maintenance_mark" ]; }
  forget_note() { noted=0; }
  stack=acme-prod closed=0 sha=test backup_path=test maintenance_note="$T_DIR/note" maintenance_start Version1 2>"$T_ERR" && exit 1
  [ "$marked" = 0 ] && [ "$noted" = 0 ]
) && pass 'rollback clears the page state and note' || fail 'rollback left maintenance active'
# A signal after publication finds no awake workers. Exercise the actual exit handler.
closed_exit() {
  bash -eu -c '
    . "$T_ROOT/bin/lib/fs-probe.sh"
    . "$T_ROOT/bin/lib/worker-pause.sh"
    . <(sed -n "/^on_exit()/,/^}/p; /^maintenance_help()/,/^}/p" "$T_ROOT/bin/deploy-host.sh")
    base=$1 stack=acme-prod maintenance_note=$1/note retry=deploy
    copying=0 live=0 untouched=0 active=0 noted=1
    undisturbed() { :; }
    maintenance_page() { return 1; }
    maintenance_note_value() { echo "$1"; }
    backup_is_gone() { return 1; }
    end_log() { :; }
    sync() { cp "$base/policy" "$base/durable"; }
    workers_pause "$stack" "$maintenance_note"
    touch "$maintenance_note"
    on_exit 130
  ' bash "$T_DIR" 2>"$T_ERR"
}
: > "$T_DIR/durable"
fresh; closed_exit
assert_eq 130 $? 'the signal status survives closure'
assert_eq '--restart=unless-stopped acme-prod_worker acme-prod_media-worker' "$(cat "$T_DIR/durable")" 'exit flushes the stop even for already exited workers'
assert_not_contains "$T_DIR/calls" 'start acme-prod_' 'closure does not resume the old release'
fresh; STUB_REFUSE=unless-stopped closed_exit
assert_contains "$T_ERR" 'docker update --restart=unless-stopped acme-prod_worker acme-prod_media-worker' 'a failed exit reset names the repair'
assert_not_contains "$T_ERR" 'the workers are stopped' 'a failed reset does not promise a durable stop'
unset -f sync
for word in restarting paused removing unheard-of; do
  fresh; STUB_STATE=$word run "$T_ROOT/bin/backup.sh" --container
  assert_eq '' "$(cat "$T_DIR/during")" "a worker that is $word can work at any moment: it stops as well"
done
for word in exited created dead; do
  fresh; STUB_STATE=$word run "$T_ROOT/bin/backup.sh" --container
  assert_not_contains "$T_DIR/calls" 'stop -t 60' "a worker that is $word stands still, and nobody starts it later"
done
fresh
printf '%q --container\necho "the next line, after result $?"\n' "$T_ROOT/bin/backup.sh" | STUB_FORWARD=1 bash > "$T_OUT" 2> "$T_ERR"
assert_contains "$T_OUT" 'the next line, after result 0' 'a line that was pasted after the call still runs'
fresh
STUB_RC=1 run "$T_ROOT/bin/backup.sh" --container
assert_rc 1 'a failed backup stays failed'
assert_eq "$both" "$(workers)" 'and the workers run again'
fresh
STUB_START_FAIL=1 run "$T_ROOT/bin/backup.sh" --container
assert_rc 1 'a failed worker start fails the backup'
assert_eq '--restart=always acme-prod_worker acme-prod_media-worker' "$(cat "$T_DIR/policy")" 'a failed start keeps reboot recovery for both workers'
assert_contains "$T_ERR" 'Start them with: docker start acme-prod_worker acme-prod_media-worker' 'workers that do not start are named with the command'
fresh; STUB_KILL=1 run "$T_ROOT/bin/backup.sh" --container
[ "$T_RC" -ne 0 ] && pass 'control: the script was killed' || fail 'the script was not killed'
for attempt in $(seq 1 40); do [ "$(workers)" != "$both" ] || break; sleep 0.5; done
assert_eq "$both" "$(workers)" 'the watcher starts the workers of a killed backup again'
fresh; grep -v worker "$state" > "$state.next"; mv "$state.next" "$state"
run "$T_ROOT/bin/backup.sh" --container
assert_rc 0 'a stack without workers is backed up as well'
assert_not_contains "$T_DIR/calls" start 'and workers that somebody stopped on purpose are not started'
[ ! -e "$T_DIR/.work-lock" ] && pass 'a checkout without releases needs no lock' || fail 'a checkout got the lock file of a deployed stack'

# ---- one lock for a deployment and a backup by hand or by a timer (bin/lib/stack-work.sh) ----
# A Mac has no flock. The stand-in takes the same lock of the kernel on the descriptor it inherits, so the waiting here is real.
command -v flock >/dev/null || { printf '#!/bin/bash\nexec python3 "%s" "$@"\n' "$T_DIR/flock.py" > "$T_DIR/stubs/flock"; chmod +x "$T_DIR/stubs/flock"; }
cat > "$T_DIR/flock.py" <<'PY'
import fcntl, sys, time
end = time.time() + (float(sys.argv[2]) if sys.argv[1] == '-w' else 0)
while True:
    try:
        fcntl.flock(int(sys.argv[-1]), fcntl.LOCK_EX | fcntl.LOCK_NB)
        sys.exit(0)
    except BlockingIOError:
        if time.time() >= end:
            sys.exit(1)
        time.sleep(0.1)
PY
stack="$T_DIR/acme-prod"; mkdir -p "$stack/releases"; mv "$T_DIR/env" "$stack/.env"
# The .env behind a link belongs to the same stack.
ln -s acme-prod/.env "$T_DIR/env"
until_true() { local attempt; for attempt in $(seq 1 100); do ! "$@" || return 0; sleep 0.1; done; return 1; }
touch "$T_DIR/deploying"
# Holds the lock like bin/deploy-host.sh until the file is gone.
( . "$T_ROOT/bin/lib/stack-work.sh"; stack_work_lock "$stack" 1 test >/dev/null; touch "$T_DIR/holds"
  while [ -e "$T_DIR/deploying" ]; do sleep 0.2 5<&-; done ) &
until_true test -e "$T_DIR/holds"
fresh
"$T_ROOT/bin/backup.sh" --container > "$T_DIR/timer.out" 2>&1 & timer=$!
until_true grep -q 'waits up to' "$T_DIR/timer.out"
assert_contains "$T_DIR/timer.out" 'The backup waits up to 60 minutes: a deployment or a backup of this stack is running' 'a timer beside a deployment waits and says so'
assert_not_contains "$T_DIR/calls" 'stop -t 60' 'it stops no worker meanwhile, so it cannot start one later'
# The deployment fails after a breaking migration: it leaves the workers stopped, and a note.
grep -v worker "$state" > "$state.next"; mv "$state.next" "$state"
printf 'release 0123456789012345678901234567890123456789\nbackup /var/www/html/backend/var/data/backups/acme-prod-backup-20270115T031500Z-mariadb.tar.gz\nmigration Version20270115120000\nend\n' > "$stack/.deploy-maintenance"
rm "$T_DIR/deploying"; wait "$timer"; assert_eq 0 $? 'after the deployment the backup runs'
assert_eq '' "$(workers)" 'and starts no worker of the former release on the new schema'
assert_contains "$T_DIR/calls" 'exec -i -w /var/www/html -e BACKUP_PROTECT=acme-prod-backup-20270115T031500Z-mariadb.tar.gz acme-prod_php' 'it spares the backup from before the migration, which it learned after the wait'
fresh; run "$T_ROOT/bin/backup.sh" --container
assert_eq '' "$(workers)" 'even unexpectedly running workers stay stopped on a closed site'
assert_not_contains "$T_DIR/calls" '--restart=always' 'a closed site never arms automatic recovery'
rm "$stack/.deploy-maintenance"
fresh; run "$T_ROOT/bin/backup.sh" --container
assert_not_contains "$T_DIR/calls" BACKUP_PROTECT 'without a closed site no archive is special'
assert_not_contains "$T_OUT" 'waits up to' 'and the lock is free'
# A killed backup: its watcher keeps the lock until the workers run, otherwise a deployment would find none to stop.
fresh; STUB_KILL=1 "$T_ROOT/bin/backup.sh" --container >/dev/null 2>&1
( exec 5< "$stack/.work-lock"; flock -w 20 5; workers > "$T_DIR/after-kill" )
assert_eq "$both" "$(cat "$T_DIR/after-kill")" 'who gets the lock after a kill finds the workers running'
# Kill the deployment on either side of publishing the note, before workers_stay_stopped cancels its backup watcher.
for phase in before after down persisted; do
  fresh
  bash -eu -c '
    . "$T_ROOT/bin/lib/stack-work.sh"
    . "$T_ROOT/bin/lib/worker-pause.sh"
    sync() { :; }
    maintenance_mark="$1/maintenance/on"
    . <(sed -n "/^mark_command=/p;/^maintenance_page()/,/^}/p" "$T_ROOT/bin/deploy-host.sh")
    page=yes; [ "$2" != down ] || page=down
    page_known() { echo "$page"; }
    dc() { [ "$1 $2 $3 $4 $5" = "exec -T caddy sh -c" ] && (export -f sync; bash -c "$6"); }
    stack_work_lock "$1" 1 test
    workers_pause acme-prod "$1/.deploy-maintenance"
    if [ "$2" != before ]; then write_note "$1/.deploy-maintenance" "closed"; fi
    if [ "$2" = persisted ]; then maintenance_page && workers_persist_stop acme-prod; fi
    cp "$3/policy" "$3/at-kill"
    kill -9 "$$"
  ' bash "$stack" "$phase" "$T_DIR"
  assert_eq 137 $? "the deployment died $phase publication with its watcher still armed"
  ( exec 5< "$stack/.work-lock"; flock -w 20 5 ) && pass 'the watcher released the lock' || fail 'the watcher kept the lock'
  if [ "$phase" = before ]; then
    [ ! -e "$stack/maintenance/on" ] && pass 'the site stays open' || fail 'the site closed without a note'
    assert_eq "$both" "$(workers)" 'a killed deployment recovers both workers while the site is open'
  else
    if [ "$phase" = down ]; then
      [ ! -e "$stack/maintenance/on" ] && pass 'no marker without Caddy' || fail 'unexpected marker'
    else
      [ -f "$stack/maintenance/on" ] && pass 'the maintenance marker stands' || fail 'the site stayed open after publication'
    fi
    assert_contains "$stack/.deploy-maintenance" closed 'the maintenance note was published before the kill'
    assert_not_contains "$T_DIR/calls" 'start acme-prod_' 'the watcher never starts workers after the site closes'
    assert_eq '' "$(workers)" 'both old workers remain stopped'
    if [ "$phase" = after ]; then
      assert_eq '--restart=always acme-prod_worker acme-prod_media-worker' "$(cat "$T_DIR/at-kill")" 'the note precedes the end of backup recovery'
    fi
    assert_eq '--restart=unless-stopped acme-prod_worker acme-prod_media-worker' "$(cat "$T_DIR/policy")" 'the stop policy covers both workers before migration'
    rm -f "$stack/maintenance/on"
    rm "$stack/.deploy-maintenance"
  fi
done
# Nobody waits for ever, and a host without flock is told.
printf '#!/bin/bash\nexit 1\n' > "$T_DIR/stubs/flock"; chmod +x "$T_DIR/stubs/flock"
fresh; run "$T_ROOT/bin/backup.sh" --container
assert_rc 1 'a deployment that does not end stops the backup'
assert_contains "$T_ERR" 'is still running, or flock is missing; no backup was made' 'with the reason'
assert_eq "$both" "$(workers)" 'and no worker was touched'
finish
