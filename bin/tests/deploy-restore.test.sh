#!/bin/bash
# A deployment restore with local stand-ins. The real phase files, SQL selection, checksums and confirmation run for each engine.
set -u
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/lib/fs-probe.sh"
. "$T_ROOT/bin/lib/deploy-alphabets.sh"
. "$T_ROOT/bin/lib/deploy-restore.sh"
T_DIR=$(storage_root "$T_DIR") || exit 1

# The deployment receives the same checksum as the sidecar, only after the note was written.
sed -n '/^if command -v sha256sum /p; /^note() {/,/^}/p' "$T_ROOT/bin/backup.sh" > "$T_DIR/note.sh"
write_checksum() (
  set -e -o pipefail
  . "$T_DIR/note.sh"
  work=$1
  file_size=(wc -c)
  note "$T_DIR/archive" archive ''
  printf '%s\n' "$sum_of_archive"
)
printf abc > "$T_DIR/archive"
run write_checksum "$T_DIR"
assert_rc 0 'the verified archive supplies its digest'
assert_eq 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad' "$(cat "$T_OUT")" 'deployment receives the SHA-256 of the archive'
assert_eq "$(cat "$T_OUT")  archive" "$(head -n 1 "$T_DIR/note")" 'deployment and sidecar agree'
run write_checksum "$T_DIR/missing"
assert_rc 1 'a failed sidecar write stops publication'

# Check the actual record made by the deployment before a breaking migration. Keep the fixture independent of Git and Docker.
sed -n '/^serving_writer() {/,/^}/p; /^run_backup() {/,/^}/p; /^maintenance_start() {/,/^}/p; /^forget_note() {/p; /^maintenance_note_value() {/p' "$T_ROOT/bin/deploy-host.sh" > "$T_DIR/run-backup.sh"
make_record() (
  set -e -o pipefail
  . "${record_source:-$T_DIR/run-backup.sh}"
  on_disk() { :; }
  base=$T_DIR; previous=$base/releases/old; sha=incoming; stack=shop-stage; closed=0 maintenance_note=$T_DIR/.deploy-maintenance
  mkdir -p "$base/tmp" "$previous"
  echo site-v2.0.0 > "$previous/.deploy-version"
  [ "${first_deploy:-0}" = 0 ] || previous=''
  export APP_VERSION=v3.12.0
  progress() { :; }
  backup_settings() { :; }
  workers_pause() { :; }
  dc() {
    printf '%s\n' "$APP_VERSION" "$*" > "$base/backup-command"
    echo "backup: verified $proof_digest 2026-12-27T12:15:00Z"
    echo "backup: wrote /var/www/html/backend/var/data/backups/$name (22 bytes)"
  }
  serving_writer "$previous" || exit 1
  run_backup
  if [ "${first_deploy:-0}" = 1 ]; then
    [ -z "$backup_proof" ]
  else
    [ "$backup_proof" = "$proof_digest 2026-12-27T12:15:00Z" ]
  fi
)
name=shop-stage-backup-20261227T121500Z-mariadb.tar.gz
proof_digest=$(printf '%064d' 3)
ledger=backend/src/Core/Newsletter/Infrastructure/Retention/FilesystemNewsletterErasureLedger.php
mkdir -p "$T_DIR/releases/old/${ledger%/*}"
run make_record
assert_rc 1 'a missing serving ledger stops deployment'
assert_contains "$T_ERR" 'Cannot check newsletter withdrawals' 'deployment names the failed probe'
assert_eq no "$([ -f "$T_DIR/backup-command" ] && echo yes || echo no)" 'no backup after a failed probe'
echo '<?php' > "$T_DIR/releases/old/$ledger"
run make_record
assert_rc 0 'a verified deployment backup creates a record'
assert_eq v3.12.0 "$(head -n 1 "$T_DIR/backup-command")" 'deployment backup keeps the incoming app_version'
assert_eq "old incoming $proof_digest 2026-12-27T12:15:00Z" "$(note_line "$T_DIR/.restore-$name")" 'the running commit comes before the incoming script'
assert_contains "$T_DIR/backup-command" '-e BACKUP_RECORDS_WITHDRAWALS=false' 'site-v2.0.0 without a withdrawal writer'
cp "$T_ROOT/$ledger" "$T_DIR/releases/old/$ledger"
run make_record
assert_rc 0 'backup after upgrading the serving code'
assert_contains "$T_DIR/backup-command" '-e BACKUP_RECORDS_WITHDRAWALS=true' 'same site-v2.0.0 with a withdrawal writer'
first_deploy=1 run make_record
assert_rc 0 'first deployment without a former release'
assert_contains "$T_DIR/backup-command" '-e BACKUP_RECORDS_WITHDRAWALS=false' 'no serving release before first migration'
proof_digest=invalid run make_record
assert_rc 1 'a malformed checksum cannot replace a record'
script_commit=$(printf '%040d' 7)
mkdir -p "$T_DIR/releases/$script_commit/bin"
cp "$T_DIR/run-backup.sh" "$T_DIR/releases/$script_commit/bin/deploy-host.sh"
record_source="$T_DIR/releases/$script_commit/bin/deploy-host.sh" run make_record
assert_rc 0 'backup during back or again'
assert_eq "old $script_commit $proof_digest 2026-12-27T12:15:00Z" "$(note_line "$T_DIR/.restore-$name")" 'receipt follows the executing script'

# Run the argument and dispatch sections of the installed command against configuration and release stand-ins.
sed -n '/^if \[ "\$2" = restore /,/^case "\$action:\$#"/p; /^if \[ "\$action" = restore /,/^fi$/p' "$T_ROOT/bin/deploy-admin.sh" > "$T_DIR/admin.sh"
sed -n '/^outlive_caller() {/p' "$T_ROOT/bin/lib/deploy-root-config.sh" > "$T_DIR/signals.sh"
dispatch() (
  . "$T_DIR/signals.sh"
  set -e -o pipefail
  CONFIG_ROOT=$T_DIR/config; cfg_base=$T_DIR; state=$base_dir; cfg_stack=shop-stage; usage=usage
  cfg_url=test; cfg_keep=2; cfg_env=stage; cfg_repository_url=test; cfg_nginx=1; cfg_caddy=2; cfg_repository=test
  running=$former
  has() { grep -q "$@"; }
  refuse() { exit 2; }
  fail() { exit 1; }
  deploy_commit_ok() { [[ "$1" =~ ^[0-9a-f]{40}$ ]]; }
  release_recorded() { [ "$1" = "$former" ] || [ "$1" = "$incoming" ]; }
  version_of() { echo 4.0.0; }
  left_releases() { :; }
  contains() { :; }
  STATE_ROOT=$base_dir; self_dir=$T_DIR/installed
  stack_env() {
    case "$1" in
      MEDIA_VOLUME_PATH) printf '%s' "${media_path:-./media}" ;;
      MAIL_VOLUME_PATH) printf '%s' "${mail_path:-$T_DIR/mail}" ;;
    esac
  }
  # Bash restores redirections before the EXIT trap in this subshell. Capture its notice explicitly.
  echo() { case "$*" in Stopped,*|"Restore stopped"*) builtin echo "$@" >> "$T_ERR" ;; *) builtin echo "$@" ;; esac; }
  stack_repair() { echo repaired; }
  ended() { [ "$1" = "$former" ]; }
  record() { :; }
  left_settle() { :; }
  drop_note() { rm -f "$1"; echo "removed $1"; }
  bash() {
    case "${dispatch_mode:-}" in
      cancel) return 2 ;;
      failed) return 1 ;;
      disconnect) command bash -c 'kill -HUP "$PPID"; kill -PIPE "$PPID"' ;;
    esac
    echo "$RESTORE_NAME.abcdef" > "$state/restoring"
    printf '%s %s %s %s\n' "$environment" "$1" "$3" "$RESTORE_NAME"
  }
  . "$T_DIR/admin.sh"
)
former=$(printf '%040d' 1); incoming=$(printf '%040d' 2); base_dir=$T_DIR/state
mkdir -p "$T_DIR/media" "$T_DIR/mail" "$T_DIR/tmp/files" "$base_dir/private" "$T_DIR/config/account" "$T_DIR/releases/$incoming/bin/lib"
: > "$T_DIR/releases/$incoming/bin/lib/deploy-restore.sh"
echo STACK=shop-stage > "$T_DIR/config/account/stage.conf"
run dispatch shop-stage restore "../$name"
assert_rc 2 'no traversal through the archive argument'
run dispatch shop-stage restore "$name"
assert_rc 2 'a short commit in the record cannot select a release'
echo "$former $incoming $proof_digest 2026-12-27T12:15:00Z" > "$T_DIR/.restore-$name"
run dispatch shop-stage restore "/var/www/html/backend/var/data/backups/$name"
assert_rc 0 'the three argument command accepts the exact path reported by status'
assert_contains "$T_OUT" "stage $T_DIR/releases/$incoming/bin/deploy-host.sh $former $name" 'the incoming script selects the former commit'
assert_not_contains "$T_OUT" 'campaigns are on hold' 'no hold notice without a hold'
mkdir -p "$base_dir/$name.abcdef/work/newsletter-held"
dispatch_mode=disconnect run dispatch shop-stage restore "$name"
assert_rc 0 'the administrator survives a lost connection'
assert_contains "$T_OUT" 'Only newsletter campaigns are on hold. Reconcile later unsubscribes' 'success explains the remaining hold'
assert_contains "$T_OUT" "removed $base_dir/restoring" 'the administrator finishes recovery bookkeeping'
mv "$base_dir/$name.abcdef/work/newsletter-held" "$base_dir/$name.abcdef/work/newsletter-off"
run dispatch shop-stage restore "$name"
assert_rc 0 'the former image can serve again'
assert_contains "$T_OUT" 'Newsletter is off because this release cannot safely replay withdrawals' 'success explains the module switch'
assert_contains "$T_OUT" 'Reconcile later unsubscribes before switching Newsletter on in Modules' 'operator has a recovery path'
dispatch_mode=failed run dispatch shop-stage restore "$name"
assert_rc 1 'the wrapper reports a failed restore'
assert_contains "$T_ERR" "repeat deploy-admin.sh shop-stage restore $name" 'failure names the exact retry'
dispatch_mode=cancel run dispatch shop-stage restore "$name"
assert_rc 2 'initial cancellation is a refusal'
assert_contains "$T_ERR" 'Stopped, nothing was changed.' 'neutral cancellation notice'
assert_not_contains "$T_OUT" repaired 'no temporary directory cleanup before confirmation'
assert_not_contains "$T_ERR" 'Restore stopped' 'no recovery advice for an initial refusal'
for media_path in "$base_dir" "$base_dir/private" ./tmp/files ./releases .; do
  run dispatch shop-stage restore "$name"
  assert_rc 2 "refuse media overlapping deployment files at $media_path"
  assert_not_contains "$T_OUT" repaired 'storage checks precede cleanup of the deployment directory'
done
unset media_path
mail_path=$base_dir run dispatch shop-stage restore "$name"
assert_rc 2 'mail must not contain the recovery directory'
echo other > "$base_dir/restoring"
run dispatch shop-stage restore "$name"
assert_rc 2 'a different unfinished restore blocks this one'
echo STACK=shop-stage > "$T_DIR/config/account/dev.conf"
run dispatch shop-stage restore "$name"
assert_rc 2 'ambiguous stack name'

check_storage() (
  set -e -o pipefail
  stack=shop-stage; database_volume=''; base=$T_DIR; phase=prepare
  MEDIA_VOLUME_PATH=$base/media; MAIL_VOLUME_PATH=$base/mail
  mkdir -p "$MEDIA_VOLUME_PATH" "$MAIL_VOLUME_PATH"
  realpath() { (cd "$2" && pwd -P); }
  docker() {
    case "$*" in
      'volume ls -q') echo shop-stage_data ;;
      'volume inspect '*)
        jq -n --arg p "$base" --arg s "$stack" --arg o "$owner" '
          ["media","mail","data"] | map({Name: ($s+"_"+.), Driver:"local",
          Labels:{"com.docker.compose.project":$o}, Options:(if .=="data" then null else {device:($p+"/"+.)} end)})' ;;
      *'.Mounts'*) jq -n --arg v "$data" '["media","mail","data"] | map({Name: ("shop-stage_"+(if .=="data" then $v else . end)), Destination:("/var/www/html/backend/var/"+.)})' ;;
      *'.Config.Labels'*) echo "$stack" ;;
      *) return 1 ;;
    esac
  }
  restore_volumes
)
owner=shop-stage; data=data
run check_storage
assert_rc 0 'independent local mounts'
owner=other run check_storage
assert_rc 1 'a foreign volume is refused'
data=elsewhere run check_storage
assert_rc 1 'the source must actually mount the volume'

sqlite_timeout() (
  db=sqlite; sqlite=basic.sqlite
  restore_reader() { "$1" "$2" "$3" :memory: "$5"; }
  restore_sql 'PRAGMA busy_timeout'
)
if command -v php >/dev/null && php -r 'exit(class_exists("SQLite3") ? 0 : 1);'; then
  run sqlite_timeout
  assert_eq 30000 "$(cat "$T_OUT")" 'preflight waits for transient SQLite locks'
fi

# The restore runs with errexit, as in deploy-host. Use a subshell so failures reach run without disabling errexit.
exercise() (
  set -e -o pipefail
  RESTORE_PREFLIGHT=$T_DIR/preflight
  restore_stack "$T_DIR"
)
file_sum() { shasum -a 256 < "$1" | cut -d' ' -f1; }
sha256sum() { shasum -a 256 "$@"; }
on_disk() { :; }
move_to() { mv -f "$1" "$2"; }
env_get() { printf '%s\n' "$2"; }
event() { echo "$1" >> "$events"; [ "$stop" != "$1" ]; }
stack_work_lock() { event lock; }
caddy_config() { :; }
maintenance_page() { event closed; }
awake() {
  echo "${stack}_caddy"
  if [ "$db" != sqlite ] && [ ! -f "$RESTORE_STATE/down" ]; then echo "${stack}_$db"; fi
}
restore_volumes() { event ownership; }
docker() {
  case "$*" in
    *'/verify/bin/erasure-list-check.php'*) php "$T_ROOT/backend/bin/erasure-list-check.php" newsletter-withdrawals ;;
    *"column_name = 'user_id'"*|*"pragma_table_info"*) echo 0 ;;
    *"FROM contact_request"*) echo 4 ;;
    *"FROM post_comment"*) echo "${comments_result:-3}" ;;
    *"FROM customer"*) echo 2 ;;
    *"FROM contact_deletion"*) echo 1 ;;
    *'/store/backups'*) printf archive ;;
    "stop -t 60 ${stack}_$db") touch "$RESTORE_STATE/down" ;;
    'ps -q '*|'image inspect '*|'stop '*|'start '*) : ;;
    *) echo "unexpected docker command $1" >&2; return 1 ;;
  esac
}
dc() {
  if [[ "${5:-} ${7:-}" == "php bin/console" && -f "$RESTORE_STATE/down" ]]; then
    echo 'database did not become reachable' >&2
    return 1
  fi
  case "$*" in
    'up '*" $db") rm -f "$RESTORE_STATE/down"; event up ;;
    *'for helper in media mail'*) : ;;
    *'bin/console list --raw'*)
      case "${broken_image:-}" in
        yes) return 1 ;;
        partial) echo app:newsletter:replay-erasures; return 0 ;;
      esac
      echo 'app:admin:create
app:contact:validate-deletions
app:contact:replay-deletions
app:contact:reconcile-deletions
app:account:replay-erasures
app:mail:drain-erasures
app:newsletter:replay-erasures
doctrine:migrations:migrate'
      if [ "${former_image:-}" != yes ]; then echo app:newsletter:hold-recovery; fi ;;
    *'bin/console help '*) [ "${broken_image:-}" != help ] ;;
    *Version20261119000100.php*) : ;;
    *'file=newsletter-withdrawals.jsonl'*)
      [ "${stop:-}" != withdrawal-export ] || return 1
      if [ -f "$T_DIR/live" ]; then echo present; cat "$T_DIR/live"; else echo absent; fi ;;
    *'--export-deletions'*) file_sum "$source_file"; cat "$source_file" ;;
    *'validate-deletions'*) echo "Validated ${valid_count:-1} committed contact deletion identifiers." ;;
    *'erasures.jsonl'*)
      case "${!#}" in
        "${lost:-}"-erasures.jsonl) : ;;
        "${short:-}"-erasures.jsonl) printf 'jour' ;;
        *) printf 'journal' ;;
      esac ;;
    *'erasure-list-check.php'*) echo whole ;;
    'config --services') printf '%s\n' worker php media-worker caddy nginx node mailer ;;
    'up '*" --no-deps "*' php nginx node mailer') event start ;;
    'up '*" --no-deps "*' worker media-worker') event workers ;;
    'stop -t 60 worker media-worker') event stopped ;;
    'up '*worker*) event premature ;;
    'up '*) event up ;;
    *) return 1 ;;
  esac
}
restore_storage() {
  if [ "$1" = ro ]; then
    event snapshot
    tar -cf - -C "$T_DIR" original
  else
    [ "$db" != sqlite ] || [ "$4" = basic.sqlite ]
    [ "$db" = sqlite ] || [ "$database_volume" = "${db}_data" ]
    event replace
  fi
}
sed -n '/^start_behind_caddy() {/,/^}/p' "$T_ROOT/bin/deploy-host.sh" > "$T_DIR/start.sh"
. "$T_DIR/start.sh"
previous=''; together=0; DEPLOY_ADMIN_ACTION=restore
start_caddy() { event caddy; }
health() { event health; }
switch_current() { event current; }

stack=shop-stage; repository=$stack; IMAGE_TAG=sha-123; APP_VERSION=4.0.0; sha=123
RESTORE_CUTOFF=2026-12-27T12:15:00Z; RESTORE_LEFT=''; ENV_FILE=unused
base=$T_DIR; MEDIA_VOLUME_PATH=$base/media; MAIL_VOLUME_PATH=$base/mail; release=$base; maintenance_note=$base/closed
source_file=$T_DIR/original; printf 'private-canary' > "$source_file"
events=$T_DIR/events
export events
# Check the importer arguments, including the optional independently verified fourth journal.
mkdir -p "$T_DIR/tmp" "$T_DIR/backend/bin" "$T_DIR/bin"
mkdir -p "$T_DIR/bin/lib"
cp "$T_ROOT/bin/lib/restore-commands.sh" "$T_DIR/bin/lib/"
: > "$T_DIR/backend/bin/mail-lock.php"
cat > "$T_DIR/bin/restore.sh" <<'STUB'
#!/bin/bash
set -eu
[ "$2" = --target ] && [ "$3" = shop-stage ] && [ "$6" = --deletion-log ] &&
  [ "$8" = --deletion-sha256 ] && [ "${10}" = --newsletter-ledger ] && [ "${12}" = --account-ledger ] || exit 1
[ "$(cat "$7")" = private-canary ] && [ "$(cat "${11}")" = journal ] && [ "$(cat "${13}")" = journal ] || exit 1
echo import >> "$events"
# Run the real importer decision with either generation of PHP image.
work_base=$RESTORE_WORK_DIR
newsletter_sha256=''
newsletter_mode=replay
if [ "$#" = 15 ]; then
  [ "${14}" = --newsletter-sha256 ]
  journal=$(dirname "${11}")/newsletter-withdrawals.jsonl
  [ "${15}" = "$(cat "${11}" "$journal" | shasum -a 256 | cut -d' ' -f1)" ]
  cp "$journal" "$(dirname "${11}")/installed"
  newsletter_sha256=${15}
  withdrawal_state=present
fi
if [ "${former_image:-}" = yes ]; then
  newsletter_mode=legacy
  cp "$former_db" "$site"
fi
sql() {
  if [ "$newsletter_mode" = legacy ]; then sqlite3 "$site" "$1"; else echo 1; fi
}
unpacked() { return 1; }
started=unknown
records_withdrawals=false
die() { exit 1; }
in_php() { [ "$*" = 'php bin/console app:newsletter:hold-recovery --no-interaction' ] && echo held >> "$events"; }
STUB
sed -n '/^archived_withdrawals=absent/,/^fi$/p; /^if \[ "\$newsletter_mode" = legacy \]/,/^fi$/p' "$T_ROOT/bin/restore.sh" >> "$T_DIR/bin/restore.sh"
chmod +x "$T_DIR/bin/restore.sh"

# The independent record has the whole journal even when the live file is gone or only its prefix remains.
restore_challenge() { echo "shop-stage.${ticket:-fixture}"; }
mkdir "$T_DIR/independent"
for kind in newsletter account; do printf journal > "$T_DIR/independent/$kind"; done
proof=$(cd "$T_DIR/independent" && { echo shop-stage.fixture; sha256sum newsletter account; } | sha256sum | cut -d' ' -f1)
confirmed=$stack$'\n'$proof

close_for_migration() (
  set -e -o pipefail
  . "$T_DIR/run-backup.sh"
  local sha closed=0 workers_run_on=0 maintenance_mark=mark backup_proof="$RESTORE_DIGEST $RESTORE_CUTOFF"
  sha=$(printf '%040d' 1)
  workers_pause() { :; }
  workers_awake() { :; }
  workers_stay_stopped() { :; }
  workers_persist_stop() { :; }
  page_known() { echo yes; }
  maintenance_can_end() { :; }
  dc() { event reopen; }
  trap 'echo "${marked:-0}" > "$T_DIR/marked"' EXIT
  maintenance_start Version20261222200100
  closed=1
  comments_result=broken
  maintenance_start Version20261222200100
)

# Run both confirmation checks independently and the switch through its first health check.
sed -n '/^  if .*deploy-confirmations/,/^  fi$/p' "$T_ROOT/bin/lib/deploy-root-config.sh" > "$T_DIR/wrapper-check.sh"
sed -n '/^confirmation_note=/,/^fi$/p' "$T_ROOT/bin/deploy-host.sh" > "$T_DIR/host-check.sh"
sed -n '/^confirmation_command=/,/^health$/p' "$T_ROOT/bin/deploy-host.sh" > "$T_DIR/switch.sh"
wrapper_check() (
  cfg_base=$base
  refuse() { exit 2; }
  . "$T_DIR/wrapper-check.sh"
)
host_check() (
  DEPLOY_ADMIN_ACTION=$1
  . "$T_DIR/host-check.sh"
)
confirmation_note=$base/.deploy-confirmations
failed_switch() (
  set -e
  DEPLOY_ADMIN_ACTION='' previous=old replace=1 origin_check=verified caddy_anew='' stop=health
  end_nginx() { :; }
  . "$T_DIR/switch.sh"
)
command_dir=$base/backend/src/Core/Shared/Presentation/Console
mkdir -p "$command_dir"
touch "$command_dir/ClearObsoleteConfirmationsCommand.php"

for db in sqlite mariadb postgres; do
  RESTORE_NAME="$stack-backup-20261227T121500Z-$db.tar.gz"
  RESTORE_STATE=$T_DIR/$db; mkdir "$RESTORE_STATE"
  printf archive > "$base/input"
  RESTORE_DIGEST=$(file_sum "$base/input")
  : > "$events"; stop=''
  touch "$base/tmp/untouched"
  broken_image=yes run exercise <<< "$confirmed"
  assert_rc 1 "$db: reject failed inventory before maintenance"
  assert_not_contains "$events" closed "$db: failed inventory leaves the site open"
  broken_image=help run exercise <<< "$confirmed"
  assert_rc 1 "$db: failed replay check cannot select a former image"
  assert_contains "$T_ERR" 'cannot verify newsletter withdrawal replay' "$db: name the replay check"
  assert_not_contains "$events" closed "$db: failed replay check leaves the site open"
  run exercise <<< 'shop-prod'
  assert_rc 2 "$db: wrong typed name"
  assert_contains "$T_OUT" '4 contact requests, 3 comments, 2 customers' "$db: three separate counts"
  assert_contains "$T_OUT" '2026-12-27 12:15:00 UTC' "$db: loss window"
  assert_not_contains "$events" closed "$db: cancellation leaves service alone"
  run test -f "$base/tmp/untouched"
  assert_rc 0 "$db: cancellation leaves tmp intact"
  comments_result='not a number' run exercise <<< "$stack"
  assert_rc 1 "$db: an unknown count cannot mean zero"
  RESTORE_DIGEST=$(printf '%064d' 1) run exercise <<< "$stack"
  assert_rc 1 "$db: exchanged archive"
  assert_not_contains "$events" closed "$db: no shutdown on preflight failure"
  backup_path=/backups/$RESTORE_NAME
  comments_result=broken run close_for_migration
  assert_rc 1 "$db: unreadable counts block a listed migration"
  assert_contains "$events" reopen "$db: failed capture reopens the unchanged site"
  assert_eq 0 "$(cat "$T_DIR/marked")" "$db: the exit handler does not take the reopened site for a closed one"
  run close_for_migration
  assert_rc 0 "$db: capture loss before migration and keep it on a closed retry"
  run failed_switch
  assert_rc 1 "$db: the switch fails after a listed migration"
  assert_contains "$events" health "$db: the deployment reached health"
  assert_eq "release $sha" "$(note_line "$confirmation_note")" "$db: failed health leaves the cleanup note"
  run wrapper_check
  assert_rc 2 "$db: the wrapper blocks ordinary deployment"
  run host_check ''
  assert_rc 1 "$db: the host blocks ordinary deployment"
  run wrapper_check restore
  assert_rc 0 "$db: the wrapper admits restore"
  run host_check restore
  assert_rc 0 "$db: the host admits restore"
  comments_result=broken run exercise <<< 'wrong'
  assert_contains "$T_OUT" '4 contact requests, 3 comments, 2 customers' "$db: closed stack reads the original counts"
  RESTORE_CUTOFF=2026-12-27T12:15:01Z run exercise <<< "$confirmed"
  assert_rc 1 "$db: counts for another cutoff refused"
  assert_not_contains "$events" snapshot "$db: mismatched counts cannot authorize a snapshot"
  drop_note "$maintenance_note"
  valid_count=0 run exercise <<< "$stack"
  assert_rc 1 "$db: missing contact deletions"
  assert_not_contains "$events" snapshot "$db: never proceed with a short journal"
  run exercise <<< "$stack"
  assert_rc 1 "$db: no independent cutoff evidence"
  assert_not_contains "$events" snapshot "$db: no implicit trust in the live copy"
  ticket=next run exercise <<< "$confirmed"
  assert_rc 1 "$db: cannot reuse a proof from a previous stop"
  assert_not_contains "$events" snapshot "$db: stale proof preserves the original state"
  stop=withdrawal-export run exercise <<< "$confirmed"
  assert_rc 1 "$db: failed withdrawal export"
  assert_contains "$T_ERR" 'cannot export newsletter withdrawals' "$db: a silent export failure names the journal"
  assert_not_contains "$events" snapshot "$db: an unreadable journal is not an absent one"
  for kind in newsletter account; do
    lost=$kind run exercise <<< "$confirmed"
    assert_rc 1 "$db: lost $kind journal"
    short=$kind run exercise <<< "$confirmed"
    assert_rc 1 "$db: $kind shortened to a valid prefix"
    assert_not_contains "$events" snapshot "$db: incomplete $kind stops before saving"
    assert_not_contains "$events" replace "$db: incomplete $kind preserves the source"
  done
  run close_for_migration
  assert_rc 0 "$db: resume the closed site scenario with both notes"
  stop=snapshot
  run exercise <<< "$confirmed"
  assert_rc 1 "$db: saving present state failed"
  assert_not_contains "$events" replace "$db: failure preserves present state"
  stop=replace
  broken_image=yes run exercise <<< "$confirmed"
  assert_rc 1 "$db: failed image inventory"
  assert_contains "$T_ERR" 'cannot list the PHP restore commands' "$db: explain the inventory failure"
  assert_not_contains "$events" replace "$db: missing commands stop before replacement"
  broken_image=partial run exercise <<< "$stack"
  assert_rc 1 "$db: an incomplete command list is refused"
  assert_contains "$T_ERR" 'Missing restore command' "$db: name the missing command"
  assert_not_contains "$events" replace "$db: an incomplete release cannot empty storage"
  run exercise <<< "$confirmed"
  assert_rc 1 "$db: interruption on replacement"
  saved=$RESTORE_STATE/$(cat "$RESTORE_STATE/restoring")
  assert_eq saved "$(cat "$saved/phase")" "$db: interruption leaves durable saved state"
  assert_eq private-canary "$(tar -xOf "$saved/present.tar" original)" "$db: saved copy has original bytes"
  : > "$events"; stop=''
  printf '%064d\n' 0 > "$saved/proof"
  run exercise <<< "$stack"
  assert_rc 1 "$db: damaged independent evidence"
  assert_not_contains "$events" replace "$db: recheck the evidence before a retry"
  printf '%s\n' "$proof" > "$saved/proof"
  printf damage >> "$saved/present.tar"
  run exercise <<< "$stack"
  assert_rc 1 "$db: damaged recovery copy"
  assert_not_contains "$events" replace "$db: checks the saved copy before another replacement"
  # Put back the undamaged fixture for the independent startup failure.
  size=$(wc -c < "$saved/present.tar")
  head -c "$((size - 6))" "$saved/present.tar" > "$saved/whole"
  mv "$saved/whole" "$saved/present.tar"
  : > "$events"; stop=health
  run exercise <<< "$stack"
  assert_rc 1 "$db: failed health"
  assert_eq "release $sha" "$(note_line "$confirmation_note")" "$db: failed restore health preserves cleanup"
  assert_eq ready "$(cat "$saved/phase")" "$db: import completed before health"
  assert_not_contains "$events" snapshot "$db: retry keeps the original copy"
  assert_not_contains "$events" current "$db: no premature switch"
  assert_contains "$events" import "$db: passes all three journals"
  assert_not_contains "$saved/checksums" newsletter-withdrawals.jsonl "$db: no fabricated withdrawal evidence"
  assert_contains "$events" held "$db: the importer holds newsletter campaigns without withdrawal proof"
  assert_not_contains "$events" workers "$db: failed health never starts workers"
  assert_not_contains "$events" premature "$db: first Compose start excludes workers"
  run exercise <<< 'wrong'
  assert_rc 1 "$db: cancelling a retry leaves recovery unfinished"
  : > "$events"; stop=workers
  run exercise <<< "$stack"
  assert_rc 1 "$db: failed worker startup"
  assert_eq "release $sha" "$(note_line "$confirmation_note")" "$db: failed worker startup preserves cleanup"
  assert_eq 'stopped closed' "$(tail -n 2 "$events" | paste -sd' ' -)" "$db: stop partially started workers before maintenance"
  assert_contains "$events" closed "$db: restore maintenance after a worker failure"
  assert_not_contains "$events" current "$db: no switch after worker failure"
  : > "$events"; stop=''
  run exercise <<< "$stack"
  assert_rc 0 "$db: retry after health failure"
  assert_not_contains "$events" replace "$db: never erase accepted writes on a startup retry"
  assert_eq 'lock ownership stopped start caddy health workers current' "$(paste -sd' ' "$events")" "$db: checks before switching"
  assert_not_contains "$T_OUT" private-canary "$db: no journal in the report"
  run test -d "$saved/work/newsletter-held"
  assert_rc 0 "$db: the hold notice survives startup retry"
  run test ! -e "$confirmation_note"
  assert_rc 0 "$db: a healthy restore removes the cleanup note"
  run test ! -e "$maintenance_note"
  assert_rc 0 "$db: a healthy restore also removes the maintenance note"
done

# One real migration history and a stand-in subscriber and transport. Restore the release
# that served at backup time, after an unsubscribe and a failed subsequent migration.
if command -v sqlite3 >/dev/null; then
  db=sqlite
  RESTORE_NAME="$stack-backup-20261227T121500Z-$db.tar.gz"
  RESTORE_STATE=$T_DIR/rollback
  mkdir "$RESTORE_STATE"
  export former_db=$T_DIR/former.sqlite site=$T_DIR/site.sqlite former_image=yes
  run env ROLLBACK_FIXTURE="$T_DIR" bash "$T_ROOT/bin/tests/backup-upgrade.test.sh"
  assert_rc 0 'upgrade v3.10.1 to head'
  # The subscriber and the worker stand in for the mail service on each release.
  for database in "$former_db" "$site"; do
    sqlite3 "$database" 'CREATE TABLE recipients(confirmed INTEGER); INSERT INTO recipients VALUES(1)' || exit 1
  done
  deliverable="SELECT COUNT(*) FROM recipients WHERE confirmed AND EXISTS (SELECT 1 FROM module_state WHERE module_id='newsletter' AND active)"
  assert_eq 1 "$(sqlite3 "$site" "$deliverable")" 'the subscriber could receive a campaign before leaving'
  sqlite3 "$site" 'UPDATE recipients SET confirmed=0' || exit 1
  assert_eq 1 "$(sqlite3 "$site" "SELECT active FROM module_state WHERE module_id='newsletter'")" 'Newsletter was active'
  printf '%s\n' '{"id":"018f0000-0000-7000-8000-000000000001","at":"2026-12-01T10:00:00+00:00","withdrawn":"018f0000-0000-7000-8000-000000000003","version":"v1","locale":"en"}' > "$T_DIR/live"
  cp "$T_DIR/live" "$T_DIR/independent/newsletter-withdrawals.jsonl"
  run sqlite3 "$site" 'ALTER TABLE missing_later_table ADD COLUMN broken TEXT'
  assert_rc 1 'a later migration fails'
  : > "$events"
  run exercise <<< "$confirmed"
  assert_rc 1 'proof without the new withdrawal cannot authorize replacement'
  assert_not_contains "$events" replace 'missing independent proof preserves the live list'
  proof=$(cd "$T_DIR/independent" && { echo shop-stage.fixture; sha256sum newsletter account newsletter-withdrawals.jsonl; } | sha256sum | cut -d' ' -f1)
  run exercise <<< "$stack"$'\n'"$proof"
  assert_rc 0 'the former site reopens'
  saved=$RESTORE_STATE/$(cat "$RESTORE_STATE/restoring")
  assert_contains "$events" current 'the site serves again'
  assert_contains "$saved/checksums" newsletter-withdrawals.jsonl 'retry protects the withdrawal'
  run cmp "$T_DIR/independent/newsletter-withdrawals.jsonl" "$saved/installed"
  assert_rc 0 'the later unsubscribe survived the rollback'
  assert_eq 0 "$(sqlite3 "$site" "SELECT active FROM module_state WHERE module_id='newsletter'")" 'the former worker cannot send newsletter mail'
  assert_eq 1 "$(sqlite3 "$site" 'SELECT confirmed FROM recipients')" 'rollback brought back the earlier confirmation'
  assert_eq 0 "$(sqlite3 "$site" "$deliverable")" 'no message can leave after rollback'
  run test -d "$saved/work/newsletter-off"
  assert_rc 0 'the operator gets the module notice on retry'
else
  echo 'SKIP: rollback from v3.10.1 to head and back was not tested because the sqlite3 program is missing.' >&2
fi
finish
