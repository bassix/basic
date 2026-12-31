#!/bin/bash
# bin/restore.sh never follows an entry of the storage of the target, whenever it is exchanged (#2284): the mail storage. storage-swap-restore
# has the media.
set -u
. "$(dirname "$0")/lib.sh"
plain=$PATH
. "$(dirname "$0")/fixtures/storage-swap.sh"

make_archive
swap_table restore mail mail/2026 mail/deletions.jsonl
finish
