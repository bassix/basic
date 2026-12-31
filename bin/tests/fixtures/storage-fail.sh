# shellcheck shell=bash
# Every call of a backup or a restore fails once (#2284). The run has to end with an error and a message, without a new archive or the word that the
# target is ready. Only the statistics refresh is advisory. Sourced after lib.sh by storage-fail-backup and storage-fail-restore.
plain=$PATH
. "$T_ROOT/bin/tests/fixtures/storage-objects.sh"
. "$T_ROOT/bin/tests/fixtures/fail-once.sh"
fail_tools "$OBJ/stubs" "$plain" docker # it runs the commands of the container for real
fail_php "$OBJ/stubs"

stopped() { # what is wrong with the end of a run
  local what=$1
  [ "$FAIL_CONTROL" = 0 ] || { [ "$T_RC" = 0 ] || printf 'the %s fails: %s' "$what" "$(tail -n 1 "$T_ERR")"; return 0; }
  [ "$T_RC" != 0 ] || printf 'the %s ends well; ' "$what"
  grep "^$what: " "$T_ERR" | grep -v ' WARNING ' > /dev/null || printf 'no message; '
}
no_archive() { stopped backup; [ "$FAIL_CONTROL" = 1 ] || [ -z "$(published)" ] || grep -qE 'is written, but|cannot remove' "$T_ERR" || printf 'an archive is published'; }
# The last clean-up comes after the word. What it leaves behind is named.
not_ready() {
  # fail_table sets line to the command that failed. The import itself must still fail closed.
  if [ "$FAIL_CONTROL" = 1 ]; then
    grep -Fxq 'restore: MariaDB table statistics refreshed' "$T_OUT" || printf 'no statistics refresh; '
  elif [[ "$line" = 'docker exec objects_mariadb sh -c '*' exec mariadb-check --user=root --analyze -- "$MARIADB_DATABASE"' ]]; then
    [ "$T_RC" = 0 ] || printf 'statistics failure stopped the restore; '
    grep -Fxq 'restore: WARNING MariaDB statistics refresh failed after import' "$T_ERR" || printf 'no statistics warning; '
    ! grep -Fq 'MariaDB table statistics refreshed' "$T_OUT" || printf 'statistics reported as refreshed; '
    grep -Fxq 'restore: OK into project objects' "$T_OUT" || printf 'restore did not finish; '
    return 0
  fi
  stopped restore
  [ "$FAIL_CONTROL" = 1 ] || ! grep -q '^restore: OK' "$T_OUT" || grep -q 'cannot remove' "$T_ERR" || printf 'the target is called ready'
}
live() { reset live; }
target() { reset target; }
