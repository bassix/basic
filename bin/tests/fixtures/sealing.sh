# shellcheck shell=bash
# sealing_backend <directory>: the encryption of the backup copies (#2626) as it is, for the local PHP. Only the judge of the lists is list-check.sh, because
# the classes of the application need a newer PHP than the tooling may have. LIST_CHECK names it. Sourced after lib.sh.
sealing_backend() {
  local classes=src/Core/Shared/Infrastructure/Backup
  export LIST_CHECK="$T_ROOT/bin/tests/fixtures/list-check.sh"
  mkdir -p "$1/bin" "$1/$classes"
  cp "$T_ROOT/backend/bin/backup-seal.php" "$1/bin/" && cp "$T_ROOT/backend/$classes/"*.php "$1/$classes/" || fail 'the encryption is not there'
  cat > "$1/bin/erasure-list-check.php" <<'PHP'
<?php
putenv('LIST_CHECK_REAL=' . PHP_BINARY);
passthru(escapeshellarg((string) getenv('LIST_CHECK')) . ' ' . escapeshellarg($argv[1] ?? ''), $code);
exit($code);
PHP
}
# small_archive <file> <text> [damaged] [bytes]: an archive as bin/backup.sh writes it, with so many random bytes, and its checksum beside it. The checksum file says nothing about the lists.
small_archive() {
  local stage; stage=$(mktemp -d "${1%/*}/.stage.XXXXXX") && mkdir "$stage/mail" || return 1
  echo '{"schema_version":1,"doctrine_migration":"Version1","installation_ready":true,"schema_checked":true}' > "$stage/manifest.json"; printf '%s\n' "$2" > "$stage/content"; : > "$stage/mail/deletions.jsonl"; [ -z "${3:-}" ] || echo '{}' > "$stage/mail/deletions.jsonl"
  mkdir "$stage/db" && cp "$stage/manifest.json" "$stage/db/recovery.json" || return 1
  : > "$stage/noise"; [ -z "${4:-}" ] || head -c "$4" /dev/urandom > "$stage/noise" || return 1 # a Mac knows no "head -c 0"
  find "$stage" -exec touch -t 202601010000 {} + # the same size in every run: the failure tables compare the calls
  tar -cf - -C "$stage" manifest.json db content noise mail | gzip -n > "$1" && rm -r "$stage" && printf '%s  %s\n' "$(shasum -a 256 < "$1" | cut -d' ' -f1)" "${1##*/}" > "$1.sha256"
}
