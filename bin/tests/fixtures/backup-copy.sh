# shellcheck shell=bash
# A checkout with the scripts of the backup copy (#2626), a stack "acme-prod" on its host and stand-ins for docker, df and flock, for backup-copy and
# backup-copy-fail. The encryption is the real one, with the local PHP. Nothing is contacted. Sourced after lib.sh and needs_php.
T_DIR=$(cd "$T_DIR" && pwd -P); T_OUT="$T_DIR/stdout"; T_ERR="$T_DIR/stderr"
canary="canary-of-the-database-$RANDOM$RANDOM"
tree="$T_DIR/tree"; script="$tree/bin/backup-copy.sh"; target="$T_DIR/target"; backups="$T_DIR/backups"
. "$T_ROOT/bin/tests/fixtures/sealing.sh"; sealing_backend "$tree/backend"
mkdir -p "$tree/bin/lib" "$T_DIR/stubs" "$target" "$T_DIR/media/private/uuid" "$T_DIR/mail"
cp "$T_ROOT"/bin/{backup-copy,_base,_project}.sh "$tree/bin/"
cp "$T_ROOT"/bin/lib/{backup-copy,stack-work,fs-probe,env-value}.sh "$T_ROOT/bin/lib/share.pl" "$tree/bin/lib/"
# The stand-in for bin/restore.sh keeps what it was given.
cat > "$tree/bin/restore.sh" <<SH
#!/bin/bash
PATH=\${FAIL_PLAIN:-\$PATH} # its own calls are none of the script (fail-once.sh)
printf '%s\n' "\$@" > "$T_DIR/restore-arguments"
cp "\$1" "$T_DIR/restored.tar.gz"
ls -ld "\$(dirname "\$1")" | cut -c1-10 > "$T_DIR/restore-mode"
exit "\${STUB_RESTORE_RC:-0}"
SH
chmod +x "$tree/bin/restore.sh"
real_php=$(command -v php)
cat > "$T_DIR/stubs/php" <<SH
#!/bin/bash
if [[ "\$1" == *backup-schema.php ]]; then
  case "\${STUB_SCHEMA:-0}" in
    1) cat >/dev/null; echo complete; exit 0 ;;
    0) if [ ! -f "$T_ROOT/backend/vendor/autoload.php" ]; then cat >/dev/null; echo incomplete; exit 0; fi ;;
    transport) awk '/"settings","timezone"/ {a=1} /"mail_content_erasure","id"/ {b=1} END {print (a && b ? "complete" : "incomplete")}'; exit ;;
  esac
fi
case "\$1" in *media-lock.php|*mail-lock.php) echo locked; read -r release; exit 0 ;; *erasure-list-check.php) LIST_CHECK_REAL="$real_php" exec "$T_ROOT/bin/tests/fixtures/list-check.sh" "\$2" ;; esac
[ "\$1" != -r ] || [ "\${STUB_NO_SODIUM:-0}" = 0 ] || exit 1
[ "\$1" = -r ] || [ -z "\${STUB_MEANWHILE:-}" ] || eval "\$STUB_MEANWHILE" # somebody else, after the script has looked and before it writes
exec "$real_php" "\$@"
SH
# The container of the stack: the same script, with the data volume in the directory of this test.
cat > "$T_DIR/stubs/docker" <<SH
#!/bin/bash
printf 'docker %s\n' "\$*" >> "$T_DIR/calls"
[ "\$*" != 'info --format {{.DockerRootDir}}' ] || { echo "\${STUB_DOCKER_ROOT-/nowhere/docker}"; exit 0; } # on a Mac it is in another machine, as here
[ "\${STUB_DOWN:-0}" = 0 ] || { echo 'Error: container is not running' >&2; exit 1; }
inside=/var/www/html/backend/var/data/backups
case "\$1 \$2 \$3 \$4" in
  'exec -i acme-prod_php php')
    shift 4; arguments=("\${@//\$inside/$backups}")
    if [ "\${arguments[0]}" = bin/mail-lock.php ] && [ "\${arguments[1]}" = /var/www/html/backend/var/mail ]; then
      exec "$real_php" "$T_ROOT/backend/bin/mail-lock.php" "$T_DIR/mail" "\${arguments[@]:2}"
    fi
    if [ "\${arguments[1]}" = checksum ]; then # what follows is about the encryption; an older release does not know this command
      [ "\${STUB_OLD_RELEASE:-0}" = 0 ] || { echo 'Usage: backup-seal.php' >&2; exit 2; }
      exec "$real_php" "$tree/backend/\${arguments[0]}" "\${arguments[@]:1}"
    fi
    [ -z "\${STUB_SEAL_WAITS:-}" ] || eval "\$STUB_SEAL_WAITS"
    # STUB_OLD_RELEASE=1: the container belongs to another release, whose program says other things.
    [ "\${STUB_OLD_RELEASE:-0}" = 0 ] || { "$real_php" "$tree/backend/\${arguments[0]}" "\${arguments[@]:1}" 2> /dev/null; echo 'backup-seal: sha256=0123' >&2; exit; }
    [ "\${STUB_SEAL_FAIL:-0}" = 0 ] || { printf 'half a copy'; echo 'backup-seal: writing failed (is the target full?)' >&2; exit 1; }
    if [ "\${STUB_DAMAGE:-0}" = 1 ]; then "$real_php" "$tree/backend/\${arguments[0]}" "\${arguments[@]:1}" | LC_ALL=C sed 's/sealed-backup 1/sealed-backup 2/'
    else exec "$real_php" "$tree/backend/\${arguments[0]}" "\${arguments[@]:1}"; fi ;;
  'exec acme-prod_php stat -c') wc -c < "\${6//\$inside/$backups}" | tr -d ' ' ;;
  'exec acme-prod_php '*) shift 2; exec "\${@//\$inside/$backups}" ;;
  # Any PHP image: it holds nothing of this project, so only the mounted directories can be used.
  'run --rm -i --network')
    case "\$*" in *"-v $tree/backend/bin:/app/bin:ro -v $tree/backend/src:/app/src:ro -w /app --entrypoint php "*) ;; *) exit 91 ;; esac
    while [ "\$1" != --entrypoint ]; do shift; done
    shift 3
    [ "\${STUB_FORWARD:-0}" = 0 ] || { "$real_php" "$tree/backend/\$1" "\${@:2}"; rc=\$?; cat > /dev/null; exit "\$rc"; } # -i forwards all of the input
    exec "$real_php" "$tree/backend/\$1" "\${@:2}" ;;
  *) exit 90 ;;
esac
SH
cat > "$T_DIR/stubs/df" <<'SH'
#!/bin/bash
[ -n "${STUB_FREE:-}" ] || exec /bin/df "$@"
printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\n%s 1 1 %s 50%% /mnt/my backup\n' "${STUB_SHARE_NAME:-/dev/test}" "$STUB_FREE"
SH
. "$T_ROOT/bin/tests/fixtures/share-stat.sh"
share_stat "$T_DIR/stubs" "$T_DIR/*" # the stack itself is $T_DIR
. "$T_ROOT/bin/tests/fixtures/descriptor-lock.sh"
chmod +x "$T_DIR/stubs/"*
export PATH="$T_DIR/stubs:$PATH"
unset DOCKER_ENV_FILE DOCKER_LIST_ROOT BACKUP_TARGET BACKUP_PUBLIC_KEY
conf="$T_DIR/host.env"
write_conf() { # $1 target, $2 public key, further lines
  printf 'APP_NAME=acme-prod\nDB=sqlite\nBACKUP_TARGET=%s\nBACKUP_PUBLIC_KEY=%s\nMEDIA_VOLUME_PATH=./media\nMAIL_VOLUME_PATH=%s\n' "$1" "$2" "$T_DIR/mail" > "$conf"; shift 2
  for line in "$@"; do printf '%s\n' "$line" >> "$conf"; done
}
record="$T_DIR/.backup-copies" # of the host, in the directory of the stack
host() { run "$script" --env-file "$conf" "$@"; }
copies() { ls "$target" | grep -c '\.sealed$'; }
newest_copy() { tail -n 2 "$record" | head -n 1 | cut -d' ' -f2; } # the name in the last line of the record
only_newest() { # every other copy goes out of the way, for the next case
  local file keep; keep=$(newest_copy)
  for file in "$target"/*.sealed "$target"/*.sealed.sha256; do
    [ ! -e "$file" ] && [ ! -L "$file" ] || case "${file##*/}" in "$keep"|"$keep.sha256") ;; *) away "$file" ;; esac
  done
}
away() { mv "$@" "$(mktemp -d "$T_DIR/away.XXXXXX")/"; hash -r; } # out of the way, for the next case
only_finished() { assert_eq '' "$(ls -A "$target" | grep unfinished)" "$1: no unfinished file remains"; }
