#!/bin/bash
# Guard against large binary files in the repository (binary-file rule in plan/00-way-of-working.md and AGENTS.md).
# Binary files are welcome as source or test material (brand assets, fonts, fixture media, Playwright reference
# screenshots); the guard fails on a binary file of 2 MB (2097152 bytes) or more in the index.
# Binary = a known binary extension or git's own heuristic (`git ls-files --eol` reports i/-text, a NUL byte in the
# first 8000 bytes). What may not enter at all (uploads, build output, reports, backups, databases) is a matter of
# .gitignore and review, not of this size check.
# The scan runs on the real repository and on temporary ones that prove it still rejects what it must.
set -u
. "$(dirname "$0")/lib.sh"

MAX=2097152
EXTENSIONS=' png jpg jpeg gif webp avif ico woff woff2 ttf otf pdf zip mp4 webm mov '

# scan <repository> prints one line per violation and returns 1 when there is one. File names are read NUL-delimited
# (`-z`), so names with spaces or non-ASCII characters are not quoted by Git; a failed size lookup is a violation.
scan() {
	local repo=$1 meta path ext size bad=0 binary
	while IFS= read -r -d '' entry; do
		meta=${entry%%$'\t'*}
		path=${entry#*$'\t'}
		ext=$(printf '%s' "${path##*.}" | tr '[:upper:]' '[:lower:]')
		binary=0
		case "$EXTENSIONS" in *" $ext "*) [ "$path" != "$ext" ] && binary=1 ;; esac
		case "$meta" in *'i/-text'*) binary=1 ;; esac
		[ "$binary" -eq 1 ] || continue
		if ! size=$(git -C "$repo" cat-file -s ":$path" 2>/dev/null); then
			echo "size of binary file not readable: $path"
			bad=1
		elif [ "$size" -ge "$MAX" ]; then
			echo "binary file not under 2 MB ($size bytes): $path"
			bad=1
		fi
	done < <(git -C "$repo" ls-files -z --eol)
	return $bad
}

# fixture <name> creates an empty temporary repository and sets F to its path.
fixture() {
	F="$T_DIR/$1"
	mkdir -p "$F"
	git -C "$F" init -q
	mkdir -p "$F/src" "$F/fixtures/demo/media" "$F/frontend/e2e/visual/shots"
	printf 'text\n' >"$F/src/readme.md"
}

add() { git -C "$F" add -- "$1"; }

fixture clean
printf '\211PNG\r\n\032\n\000' >"$F/fixtures/demo/media/photo.png"
printf '\211PNG\r\n\032\n\000' >"$F/frontend/e2e/visual/shots/start-light.png"
head -c $((MAX - 1)) /dev/zero >"$F/src/just-under-2mb.bin"
add src/readme.md && add fixtures/demo/media/photo.png && add frontend/e2e/visual/shots/start-light.png && add src/just-under-2mb.bin
run scan "$F"
assert_rc 0 'text, a small fixture binary, a PNG snapshot and a file just under 2 MB pass'

fixture bigpng
head -c "$MAX" /dev/zero >"$F/fixtures/demo/media/big.png"
add fixtures/demo/media/big.png
run scan "$F"
assert_rc 1 'a PNG of exactly 2 MB fails (the rule says under 2 MB)'
assert_contains "$T_OUT" 'fixtures/demo/media/big.png' 'the violation names the file'
assert_contains "$T_OUT" 'not under 2 MB' 'the violation says why'

fixture upper
# NUL-free text content: only the extension can mark this file as binary.
awk 'BEGIN { for (i = 0; i < 80000; i++) print "text content that is larger than two megabytes in total, no NUL byte" }' >"$F/src/PHOTO.JPG"
add src/PHOTO.JPG
run scan "$F"
assert_rc 1 'the extension check ignores case and needs no NUL byte'

fixture nul
{ printf 'a\000b'; head -c $((MAX + 1)) /dev/zero; } >"$F/src/blob"
add src/blob
run scan "$F"
assert_rc 1 'a binary without a known extension over 2 MB fails (git heuristic)'

fixture bigtext
awk 'BEGIN { for (i = 0; i < 80000; i++) print "a line of ordinary text that makes the file larger than two megabytes" }' >"$F/src/big.txt"
add src/big.txt
run scan "$F"
assert_rc 0 'a large text file is not a binary file'

fixture names
head -c $((MAX + 1)) /dev/zero >"$F/fixtures/demo/media/über.png"
add fixtures/demo/media/über.png
run scan "$F"
assert_rc 1 'an oversized file with a non-ASCII name fails'
assert_contains "$T_OUT" 'über.png' 'the violation names the non-ASCII file'
fixture spaced
head -c $((MAX + 1)) /dev/zero >"$F/fixtures/demo/media/two words.png"
add "fixtures/demo/media/two words.png"
run scan "$F"
assert_rc 1 'an oversized file with a space in its name fails'

fixture untracked
head -c $((MAX + 1)) /dev/zero >"$F/src/not-added.png"
run scan "$F"
assert_rc 0 'only tracked files count'

run scan "$T_ROOT"
assert_rc 0 'the repository has no binary file over 2 MB'
finish
