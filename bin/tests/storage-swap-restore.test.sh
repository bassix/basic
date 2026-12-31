#!/bin/bash
# bin/restore.sh never follows an entry of the storage of the target, whenever it is exchanged (#2284): the media. storage-swap-restore-mail
# has the mail storage; together they would take two minutes.
set -u
. "$(dirname "$0")/lib.sh"
plain=$PATH
. "$(dirname "$0")/fixtures/storage-swap.sh"

make_archive
swap_table restore media media/private media/private/asset/original
finish
