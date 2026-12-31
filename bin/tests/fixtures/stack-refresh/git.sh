#!/bin/bash
# Only the range query is needed: no fixture Git repository or mutable index.
case "$3 $4" in
'diff --quiet')
	shift 7
	for path in "$@"; do
		for changed in ${FAKE_CHANGED:-}; do
			case "$changed" in "$path" | "$path/"*) exit 1 ;; esac
		done
	done
	;;
*) exit 2 ;;
esac
