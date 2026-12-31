#!/bin/bash
# Every call that bin/restore.sh makes fails once (#2284): the frame is in fixtures/storage-fail.sh.
set -u
. "$(dirname "$0")/lib.sh"
. "$(dirname "$0")/fixtures/storage-fail.sh"

make_archive
# Before the scripts have found their own files the shell itself says what is missing.
fail_table restore target restore not_ready '^dirname [^ ]*/bin/'
finish
