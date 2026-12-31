#!/bin/bash
# Every call that bin/backup.sh --container makes fails once (#2284), as a timer calls it on the host of a deployed stack, also for the very first backup.
set -u
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/tests/fixtures/storage-fail-backup.sh"
least=4 # and the new one
# As a timer calls it on the host of a deployed stack, where a deployment has closed the site: one half on the host, the other in the container.
mkdir -p "$OBJ/releases"
# The lock file stays on a host for ever, so it is there, except for the very first backup.
inside() { live; : > "$OBJ/.work-lock"; printf 'release 0123456789012345678901234567890123456789\nbackup /x/objects-backup-20260101T000000Z-mariadb.tar.gz\nmigration V\nend\n' > "$OBJ/.deploy-maintenance"; }
from_the_host() { run limited "$T_ROOT/bin/backup.sh" --container; }
fail_table 'backup --container, MariaDB' inside from_the_host complete "$harmless"
the_first() { inside; rm "$OBJ/.work-lock"; }
FAIL_ONLY='^ls -A $|^grep -qxF -- \.work-lock$' FAIL_LEAST=2 fail_table 'the first backup --container, without a lock file' the_first from_the_host complete
finish
