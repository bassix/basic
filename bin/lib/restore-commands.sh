# shellcheck shell=bash
# Probe the actual PHP image before replacing storage. A failed inventory is never a legacy image.
restore_commands() {
  local folder=$1 commands required
  shift
  [ "$folder" != postgres ] || folder=postgresql
  "$@" sh -ec 'for helper in media mail; do test -r "bin/$helper-lock.php"; done' || { echo 'Restore: cannot read the media and mail lock helpers' >&2; return 1; }
  commands=$("$@" php bin/console list --raw --no-interaction) || { echo 'Restore: cannot list the PHP restore commands' >&2; return 1; }
  for required in doctrine:migrations:migrate app:contact:validate-deletions app:contact:reconcile-deletions \
    app:contact:replay-deletions app:mail:drain-erasures app:newsletter:replay-erasures app:account:replay-erasures app:admin:create; do
    grep -Eq "^$required([[:space:]]|$)" <<< "$commands" || { echo "Missing restore command $required" >&2; return 1; }
  done
  if grep -E '^app:newsletter:hold-recovery([[:space:]]|$)' <<< "$commands" >/dev/null; then
    "$@" php bin/console help app:newsletter:replay-erasures-and-withdrawals --no-interaction >/dev/null ||
      { echo 'Restore: cannot verify newsletter withdrawal replay' >&2; return 1; }
    echo replay
  elif [ "$?" -ne 1 ]; then
    echo 'Restore: cannot check the newsletter recovery command' >&2
    return 1
  else
    "$@" test -f "migrations/$folder/core/Version20261119000100.php" || { echo 'Restore: cannot verify the Newsletter module switch migration' >&2; return 1; }
    echo legacy
  fi
}
