#!/bin/bash
# Guard of the demo media budget (R-35-50/R-35-51, stakeholder decision 2026-11-10, #941): every tracked image under
# fixtures/ stays under 2 MB, and the media of one demo set (fixtures/demo/<set>/) adds up to at most 40 MB. The per-file
# limit for every binary file of the repository is bin/tests/no-binaries.test.sh; this test adds the per-set budget so the
# growth of the Git history stays visible. The scan runs on the real repository and on temporary ones.
set -u
. "$(dirname "$0")/lib.sh"

FILE_MAX=2097152
SET_MAX=41943040
MEDIA=' jpg jpeg webp png avif gif '

# scan <repository> prints one line per violation and returns 1 when there is one. Bash 3.2: the list is sorted by path,
# so the files of one demo set are contiguous and one running total is enough.
scan() {
	local repo=$1 path ext size set current='' total=0 bad=0
	while IFS= read -r -d '' path; do
		ext=$(printf '%s' "${path##*.}" | tr '[:upper:]' '[:lower:]')
		case "$MEDIA" in *" $ext "*) ;; *) continue ;; esac
		case "$path" in fixtures/*) ;; *) continue ;; esac
		if ! size=$(git -C "$repo" cat-file -s ":$path" 2>/dev/null); then
			echo "size of fixture image not readable: $path"
			bad=1
			continue
		fi
		if [ "$size" -ge "$FILE_MAX" ]; then
			echo "fixture image not under 2 MB ($size bytes): $path"
			bad=1
		fi
		set=''
		case "$path" in fixtures/demo/*/*) set=${path#fixtures/demo/}; set=${set%%/*} ;; fixtures/project/*/*) set=${path#fixtures/project/}; set=project/${set%%/*} ;; esac
		[ -n "$set" ] || continue
		if [ "$set" != "$current" ]; then
			[ "$total" -le "$SET_MAX" ] || { echo "demo set $current over 40 MB ($total bytes)"; bad=1; }
			current=$set
			total=0
		fi
		total=$((total + size))
	done < <(git -C "$repo" ls-files -z | LC_ALL=C sort -z)
	if [ -n "$current" ] && [ "$total" -gt "$SET_MAX" ]; then
		echo "demo set $current over 40 MB ($total bytes)"
		bad=1
	fi
	return $bad
}

# fixture <name> creates an empty temporary repository and sets F to its path.
fixture() {
	F="$T_DIR/$1"
	mkdir -p "$F/fixtures/demo/alpha/media" "$F/fixtures/demo/beta/media"
	git -C "$F" init -q
}

add() { git -C "$F" add -- "$1"; }

fixture ok
head -c $((FILE_MAX - 1)) /dev/zero >"$F/fixtures/demo/alpha/media/a.webp"
head -c 1000 /dev/zero >"$F/fixtures/demo/beta/media/b.jpg"
add fixtures/demo/alpha/media/a.webp && add fixtures/demo/beta/media/b.jpg
run scan "$F"
assert_rc 0 'images under 2 MB in two small sets pass'

fixture big
head -c "$FILE_MAX" /dev/zero >"$F/fixtures/demo/alpha/media/big.jpg"
add fixtures/demo/alpha/media/big.jpg
run scan "$F"
assert_rc 1 'an image of 2 MB fails'
assert_contains "$T_OUT" 'fixtures/demo/alpha/media/big.jpg' 'the violation names the file'

fixture budget
n=0
while [ "$n" -lt 21 ]; do
	head -c $((FILE_MAX - 1)) /dev/zero >"$F/fixtures/demo/alpha/media/img$n.jpg"
	add "fixtures/demo/alpha/media/img$n.jpg"
	n=$((n + 1))
done
run scan "$F"
assert_rc 1 'a set of 21 images of almost 2 MB (over 40 MB) fails'
assert_contains "$T_OUT" 'demo set alpha over 40 MB' 'the violation names the set'

fixture split
n=0
while [ "$n" -lt 12 ]; do
	head -c $((FILE_MAX - 1)) /dev/zero >"$F/fixtures/demo/alpha/media/img$n.jpg"
	head -c $((FILE_MAX - 1)) /dev/zero >"$F/fixtures/demo/beta/media/img$n.jpg"
	add "fixtures/demo/alpha/media/img$n.jpg" && add "fixtures/demo/beta/media/img$n.jpg"
	n=$((n + 1))
done
run scan "$F"
assert_rc 0 'the budget is per set: two sets of 24 MB pass'

fixture untracked
head -c "$FILE_MAX" /dev/zero >"$F/fixtures/demo/alpha/media/not-added.jpg"
run scan "$F"
assert_rc 0 'only tracked files count'

run scan "$T_ROOT"
assert_rc 0 'the demo sets of the repository are within the budget'
finish
