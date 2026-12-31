#!/bin/bash
# Resolve only this checkout, including when invoked from a hook in another repository.
set -eu
unavailable() { echo 'FACTORY STOPPED: switch location unavailable' >&2; exit 7; }
root=$(CDPATH= cd -P "$(dirname "$0")/.." && pwd -P) || unavailable
common=$(env -i PATH="$PATH" git -C "$root" --git-dir="$root/.git" rev-parse --path-format=absolute --git-common-dir 2>/dev/null) || unavailable
[[ "$common" = /* && -d "$common" && -x "$common" ]] || unavailable
record=$common/factory-stop

case "${1:-}" in
on)
	[ "$#" = 2 ] && [[ "$2" = *[[:graph:]]* ]] || { echo 'Supply a stop reason' >&2; exit 1; }
	umask 077
	tmp=$(mktemp "$record.XXXXXX")
	trap 'rm -f "$tmp"' EXIT
	printf '%s\n' "$2" >"$tmp"
	mv -f "$tmp" "$record" ;;
off) rm -f "$record" ;;
status | check)
	if [ -e "$record" ] || [ -L "$record" ]; then
		reason=$(head -n 1 "$record" 2>/dev/null | LC_ALL=C tr -cd '[:print:]' | cut -c1-200)
		message="FACTORY STOPPED: $reason — clear with bin/factory-stop.sh off"
		if [ "$1" = check ]; then echo "$message" >&2; exit 7; fi
		echo "$message"
	elif [ "$1" = status ]; then echo 'Factory running'; fi ;;
*) echo 'Usage: bin/factory-stop.sh on "<reason>" | off | status | check' >&2; exit 1 ;;
esac
