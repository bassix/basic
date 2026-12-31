#!/bin/bash
# Content model upgrade (R-32-71/84): a verified backup first, then `app:content:upgrade` in the php container.
# Usage: bin/content-upgrade.sh [--dry-run | --commit | --rollback] [--skip-backup] [--json]
#   --dry-run   report per content what would be converted; writes nothing, needs no backup
#   (no mode)   convert and stage; the site keeps rendering Markdown
#   --commit    convert what is missing, then switch the site to blocks (rollback afterwards is the backup restore)
#   --rollback  remove what was staged; only before --commit
# Writing runs take the backup first and stop when it fails. Outside dev the backup runs inside the php container, so the
# command verifies it itself (fresh archive, this engine and schema); local dev keeps host backups the container cannot see,
# so the command is told with --skip-backup after the host backup succeeded.
set -eu -o pipefail
. "$(dirname "$0")/_docker.sh"
docker_bind_volumes || exit 1
[ -f backend/bin/console ] || { echo 'Cannot upgrade: backend/bin/console is missing.' >&2; exit 1; }
write=1; skip=0; modes=0
for arg in "$@"; do
  case "$arg" in
    --dry-run|--rollback) write=0; modes=$((modes + 1)) ;;
    --commit) modes=$((modes + 1)) ;;
    --skip-backup) skip=1 ;;
    --json) ;;
    *) echo 'usage: bin/content-upgrade.sh [--dry-run | --commit | --rollback] [--skip-backup] [--json]' >&2; exit 2 ;;
  esac
done
[ "$modes" -le 1 ] || { echo 'Use only one of --dry-run, --commit and --rollback.' >&2; exit 2; }
extra=()
if [ "$write" = 1 ] && [ "$skip" = 0 ]; then
  if [ "$DOCKER_MODE" = dev ]; then
    "$PROJECT_DIR/bin/backup.sh" --db "$DB"
    extra=(--skip-backup)
  else
    "$PROJECT_DIR/bin/backup.sh" --container --db "$DB"
  fi
fi
dc run --rm --no-deps -T php php bin/console app:content:upgrade ${1+"$@"} ${extra[@]+"${extra[@]}"}
