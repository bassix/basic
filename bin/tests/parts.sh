#!/bin/bash
# Which shell self-tests run in which part of `Tooling · Tests` (#2740, docs/ci.md "Tooling parts").
# Usage: bin/tests/parts.sh <i>/<n> [name…]   prints the suites of part i of n, the longest first; with names only those among them.
#
# Order by the longest observed time to separate slow suites. Charge the complete run for comparable loads across parts.
# Each suite goes to the part with the least work so far (seconds.txt). A suite of serial.txt runs alone, so the second
# worker of the job stands still: it counts twice. Part 1 starts with the work of the steps that only this part has.
# The split is always the one of all files, also for a selection: each job asks for its own selection and may fall back to `all` while the
# others have a list. If the split followed the selection, a suite could then be in no part.
# A name without a file belongs to part 1, where run.sh fails on it.
set -eu -o pipefail
default_seconds=5
first_part_seconds=120 # the starter guard and the MCR tests, about 60 s with both workers standing still

dir=$(cd "$(dirname "$0")" && pwd)
if ! [[ "${1:-}" =~ ^([1-9][0-9]?)/([1-9][0-9]?)$ ]] || [ "${BASH_REMATCH[1]}" -gt "${BASH_REMATCH[2]}" ]; then
	echo 'Usage: parts.sh <i>/<n> [name…], i from 1 to n' >&2
	exit 2
fi
part=${BASH_REMATCH[1]} parts=${BASH_REMATCH[2]}
shift

# without any suite every part would be empty and green
ls "$dir"/*.test.sh >/dev/null 2>&1 || { echo 'No tests found' >&2; exit 1; }
names=$(
	for file in "$dir"/*.test.sh; do
		file=${file##*/}
		printf '%s\n' "${file%.test.sh}"
	done | LC_ALL=C awk -v fallback="$default_seconds" '
		kind != "suite" && (/^#/ || NF == 0) { next }
		kind == "seconds" { seconds[$1] = $2; peak[$1] = ($3 > $2 ? $3 : $2); next }
		kind == "serial" { serial[$1] = 1; next }
		{
			workers = ($0 in serial) ? 2 : 1
			print (($0 in peak) ? peak[$0] : fallback) * workers "\t" $0 "\t" (($0 in seconds) ? seconds[$0] : fallback) * workers
		}
	' kind=seconds "$dir/seconds.txt" kind=serial "$dir/serial.txt" kind=suite - |
		LC_ALL=C sort -t "$(printf '\t')" -k1,1nr -k2,2 |
		LC_ALL=C awk -F '\t' -v part="$part" -v parts="$parts" -v first="$first_part_seconds" '
			BEGIN { load[1] = first }
			{
				least = 1
				for (p = 2; p <= parts; p++) if (load[p] + 0 < load[least]) least = p
				load[least] += $3
				if (least == part) print $2
			}'
)
if [ $# -eq 0 ]; then
	[ -z "$names" ] || printf '%s\n' "$names"
	exit 0
fi
while IFS= read -r name; do
	case " $* " in *" $name "*) [ -z "$name" ] || printf '%s\n' "$name" ;; esac
done <<<"$names"
[ "$part" = 1 ] || exit 0
for name in "$@"; do
	[ -f "$dir/$name.test.sh" ] || printf '%s\n' "$name"
done
