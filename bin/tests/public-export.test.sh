#!/bin/bash
# bin/public-export.sh (#1997): the public tree leaves out what is only ours and is refused when a name, a private address, a home
# directory, a private file or a secret is left. Each refusal is provoked in a fixture repository. No real name appears here.
. "$(dirname "$0")/lib.sh"
command -v gitleaks >/dev/null 2>&1 || { echo 'gitleaks is missing (brew install gitleaks, docs/versions.md)' >&2; exit 1; }

SCRIPT="$T_ROOT/bin/public-export.sh"
R="$T_DIR/repo" L="$T_DIR/names" OUT="$T_DIR/out"
export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.invalid GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.invalid
git init -q -b main "$R"
git -C "$R" config core.autocrlf false # a personal setting would take the line ends of Windows out of the case below
mkdir -p "$R/docs/qa"
printf '# Start\n\nAn address: 192.168.1.20, a directory: /home/user/site, a mail: you@example.org\n' >"$R/README.md"
printf 'KEY=\n' >"$R/.env.dist"
printf '# Format\n' >"$R/docs/qa/README.md"
printf '# Record on zzmachine7\n' >"$R/docs/qa/v1.0.0.md"
cp "$T_ROOT/.gitleaks.toml" "$R/.gitleaks.toml"
git -C "$R" add -A
git -C "$R" commit -q -m start
git -C "$R" tag v1.0.0
printf '# private\nentries: 2\n\nzzmachine\\d\n(?<!SETTING_)zzcustomer\n' >"$L"
export_tree() { run env BASIC_ROOT="$R" "$SCRIPT" "$@"; }

echo "== a clean tree"
export_tree v1.0.0 "$OUT" --names "$L"
assert_rc 0 "a tree without private content is exported"
assert_eq "$(printf '.env.dist\n.gitleaks.toml\nREADME.md\ndocs/qa/README.md')" "$(cd "$OUT" && find . -type f | sed 's|^\./||' | LC_ALL=C sort)" \
	"the record of our own run stays behind, everything else is there"
[ ! -e "$OUT/.git" ] && pass "no Git data is exported" || fail "no Git data is exported"
assert_contains "$T_ERR" 'Left out: 1 records' "the number of the records left out is named, not their paths"
assert_eq "" "$(git -C "$R" status --porcelain)" "the repository is untouched"
export_tree v1.0.0 "$OUT" --names "$L"
assert_rc 1 "a directory with content is refused"
assert_eq "4" "$(find "$OUT" -type f | wc -l | tr -d ' ')" "and stays as it is"
run env BASIC_ROOT="$R" PUBLIC_EXPORT_NAMES="$L" "$SCRIPT" v1.0.0 "$T_DIR/from-environment"
assert_rc 0 "the list may come from the environment"
export_tree v9.9.9 "$T_DIR/none" --names "$L"
assert_rc 1 "an unknown tag is refused"

echo "== the private list"
refused_list() { # <description> <expected message>
	export_tree v1.0.0 "$T_DIR/none" --names "$T_DIR/list"
	assert_rc 1 "$1 refuses the export"
	assert_contains "$T_ERR" "$2" "$1 is named"
	[ -z "$(ls -A "$T_DIR/none" 2>/dev/null)" ] && pass "$1 leaves nothing behind" || fail "$1 leaves nothing behind"
}
rm -f "$T_DIR/list"
refused_list 'a missing list' 'the private list of names is missing'
: >"$T_DIR/list"
refused_list 'an empty list' "one line 'entries: <number>'"
printf 'entries: 0\n' >"$T_DIR/list"
refused_list 'a list of nothing' "must not be 0"
printf 'entries: 3\nzzmachine\\d\nzzcustomer\n' >"$T_DIR/list"
refused_list 'a list that lost an entry' 'states 3 entries and holds 2'
printf 'entries: 1\nzz(machine\n' >"$T_DIR/list"
refused_list 'an invalid expression' 'entry 1 of the list of names is no valid expression'
printf 'entries: 1\n(zzmachine)?\n' >"$T_DIR/list"
refused_list 'an expression that matches everything' 'matches everything'

echo "== what is refused"
# finding <description> <expected line> <text that must not be printed>: commits what the caller changed, expects the refusal, takes it back.
finding() {
	git -C "$R" add -A -f
	git -C "$R" commit -q -m change
	export_tree HEAD "$T_DIR/none" --names "$L"
	assert_rc 1 "$1 refuses the export"
	assert_contains "$T_ERR" "$2" "$1: file, line and rule are named"
	cat "$T_OUT" "$T_ERR" >"$T_DIR/printed"
	assert_not_contains "$T_DIR/printed" "$3" "$1: the text itself is not printed"
	! grep -Eiq 'zz(machine|customer|person|m.{1,3}ller)|zz\.person|berlin' "$T_DIR/printed" && pass "$1: no canary in stdout or stderr" || fail "$1: no canary in stdout or stderr"
	[ -z "$(ls -A "$T_DIR/none" 2>/dev/null)" ] && pass "$1 leaves nothing behind" || fail "$1 leaves nothing behind"
	git -C "$R" reset -q --hard v1.0.0
	git -C "$R" clean -qfdx
}
printf '\nruns on ZZmachine4\n' >>"$R/README.md"
finding 'a machine name' 'README.md:5: forbidden name (entry 1 of the private list)' ZZmachine4
printf 'SETTING_zzcustomer is allowed, zzcustomer stands here\n' >"$R/a.txt"
finding 'a customer name' 'a.txt:1: forbidden name (entry 2 of the private list)' 'stands here'
printf '\000\001zzmachine2\000' >"$R/picture.webp"
finding 'a name in a binary file' 'picture.webp:1: forbidden name' zzmachine2
printf 'x\n' >"$R/zzcustomer.txt"
finding 'a name in a file name' '[name 2].txt:0: forbidden name (entry 2 of the private list) in the path' zzcustomer
printf 'x\n' >"$R/docs/old-ZZcustomer_berlin.txt"
finding 'a name inside of a word' 'docs/[name 2].txt:0: forbidden name (entry 2 of the private list) in the path' berlin
mkdir -p "$R/zzmachine5/logs" && printf 'nothing\nzzcustomer\n' >"$R/zzmachine5/logs/a.txt"
finding 'a name in a folder' '[name 1]/logs/a.txt:0: forbidden name (entry 1 of the private list) in the path' zzmachine5
mkdir -p "$R/zzmachine5/logs" && printf 'nothing\nzzcustomer\n' >"$R/zzmachine5/logs/a.txt"
finding 'a name in the content below such a folder' '[name 1]/logs/a.txt:2: forbidden name (entry 2 of the private list)' zzcustomer
mkdir -p "$R/zzmachine5" && printf 'open 192.168.%s.20\n' 77 >"$R/zzmachine5/zzcustomer.md"
finding 'another finding in a file with two names' '[name 1]/[name 2].md:1: private network address' 192.168.77
folder="$R/192.168.$((70 + 7)).5"
mkdir -p "$folder" && printf 'x\n' >"$folder/a.txt"
finding 'a private address in a folder' '[address]/a.txt:0: private network address in the path' 192.168.77
ln -s ../zzmachine3/file "$R/link"
finding 'a name in the target of a link' 'link:1: forbidden name' zzmachine3
TWO="$T_DIR/two-words"
printf 'entries: 2\nzzcustomer\\s+berlin\nzzmüller gmbh\n' >"$TWO"
printf 'one\nthe site of zzcustomer\nBerlin is new\n' >"$R/a.txt"
L="$TWO" finding 'a name over two lines' 'a.txt:2: forbidden name (entry 1 of the private list)' Berlin
printf 'one\r\ntwo\r\nzzcustomer\r\nberlin\r\n' >"$R/a.txt"
L="$TWO" finding 'a name over two lines of Windows' 'a.txt:3: forbidden name (entry 1 of the private list)' zzcustomer
printf 'x\n' >"$R/zzcustomer"$'\n'"berlin.txt"
L="$TWO" finding 'a file name with a line break' '[name 1].txt:0: forbidden name (entry 1 of the private list) in the path' berlin
mkdir -p "$R/of zzcustomer  berlin" && printf 'x\n' >"$R/of zzcustomer  berlin/a b.txt"
L="$TWO" finding 'a folder with blanks' 'of [name 1]/a b.txt:0: forbidden name (entry 1 of the private list) in the path' zzcustomer
printf 'zzMu\314\210ller\nGmbH\n' >"$R/a.txt"
L="$TWO" finding 'a blank of the list at a line end, and an umlaut in two parts' 'a.txt:1: forbidden name (entry 2 of the private list)' ller
printf 'zzcus\302\255tomer\342\200\213 berlin\n' >"$R/a.txt"
L="$TWO" finding 'a name with a soft hyphen' 'a.txt:1: forbidden name (entry 1 of the private list)' zzcus
{ head -c 300000 /dev/zero | tr '\0' x; printf ' zzmachine8 '; head -c 300000 /dev/zero | tr '\0' x; } >"$R/a.txt"
finding 'a name in a very long line' 'a.txt:1: forbidden name (entry 1 of the private list)' zzmachine8

echo "== what cannot be read"
printf 'zzmachine6\n' | iconv -f UTF-8 -t UTF-16LE >"$R/a.txt"
finding 'a text in UTF-16' 'a.txt:0: neither UTF-8 text nor a known picture, font or film' zzmachine6
printf 'zzm\374ller\n' >"$R/a.txt"
finding 'a text in Latin-1' 'a.txt:0: neither UTF-8 text nor a known picture' ller
printf 'zzmachine6\n' | gzip -c >"$R/a.log"
finding 'a compressed file with another ending' 'a.log:0: neither UTF-8 text nor a known picture' zzmachine6
png='\211PNG\r\n\032\n'
printf "$png"'\0\0\0\012zTXtzz\0\0abcdef----' >"$R/a.png"
finding 'a compressed text in a picture' 'a.png:0: compressed text in a picture' abcdef
printf "$png"'\0\0\0\024eXIfz\0z\0m\0a\0c\0h\0i\0n\0e\0006\0----' >"$R/a.png"
finding 'a name in UTF-16 in a picture' 'forbidden name (entry 1 of the private list)' 'no such text'
ln -s ../../elsewhere "$R/docs/link"
finding 'a link that leaves the tree' 'docs/link:0: link that leaves the tree' elsewhere
printf 'docs/a.md export-ignore\n' >"$R/.gitattributes"
printf 'x\n' >"$R/docs/a.md"
finding 'an attribute that drops a file' 'docs/a.md: only in Git, not in the export' 'no such text'
printf 'a.txt export-subst\n' >"$R/.gitattributes"
printf '$Format:%%an$\n' >"$R/a.txt"
finding 'an attribute that writes into a file' 'a.txt: other content or mode' 'no such text'

echo "== the rules without names"
printf 'open 192.168.%s.20\n' 77 >"$R/a.txt"
finding 'an address of a private network' 'a.txt:1: private network address' 192.168.77
printf 'cd /Users/%s/site\n' zzperson >"$R/a.txt"
finding 'a home directory' 'a.txt:1: home directory of a person' zzperson
printf 'write to zz.person@%s.com\n' gmail >"$R/a.txt"
finding 'a personal mail address' 'a.txt:1: address at a free mail provider' zz.person
printf 'KEY=1\n' >"$R/.env"
finding 'an environment file' '.env:0: private file' 'KEY=1'
mkdir -p "$R/ai-log" && printf 'x\n' >"$R/ai-log/session.md"
finding 'a log of a conversation' 'ai-log/session.md:0: private file' 'no such text'
printf 'see [the record](%s)\n' qa/v1.0.0.md >"$R/docs/a.md"
finding 'a link to a file that is left out' 'docs/a.md:1: link to a file that is left out' 'the record'
secret="gh""p_aB3dE5gH7jK9mN1pQ3sT5vW7yZ9bC1dF3hJ5"
printf 'token = "%s"\n' "$secret" >"$R/a.txt"
finding 'a secret' 'a.txt:1: secret (github-pat)' "$secret"
mkdir -p "$R/zzmachine5" && printf 'token = "%s"\n' "$secret" >"$R/zzmachine5/zzcustomer.txt"
finding 'a secret in a file with two names' '[name 1]/[name 2].txt:1: secret (github-pat)' zzmachine5
printf 'entries: 1\n(?=zzcustomer)\n' >"$T_DIR/look-ahead"
printf 'x\n' >"$R/zzcustomer.txt"
L="$T_DIR/look-ahead" finding 'an expression that only looks ahead' '[name 1].txt:0: forbidden name (entry 1 of the private list) in the path' zzcustomer
printf 'entries: 1\nname\n' >"$T_DIR/own-word"
printf 'x\n' >"$R/zzcustomer-name.txt"
L="$T_DIR/own-word" finding 'an entry that also matches the replacement' '[path hidden, entry 1]:0: forbidden name (entry 1 of the private list) in the path' zzcustomer

echo "== the checkout that is published holds exactly the export"
ln -s README.md "$R/link"
printf '#!/bin/bash\n' >"$R/run me.sh" && chmod +x "$R/run me.sh"
printf "$png"'\0\0\0\0IEND----' >"$R/a.png"
printf '*.log\n' >"$R/.gitignore" && printf 'x\n' >"$R/kept.log"
git -C "$R" add -A -f
git -C "$R" commit -q -m more
git -C "$R" tag v2.0.0
export_tree v2.0.0 "$T_DIR/export" --names "$L"
assert_rc 0 "a tree with a link, a script, a picture and an ignored file is exported"
assert_eq "a.png" "$(cat "$T_OUT")" "what was searched only as bytes is listed on stdout"
P="$T_DIR/publish"
fresh() { rm -rf "$P"; git init -q -b main "$P"; cp -R "$T_DIR/export/." "$P/"; git -C "$P" add -A --force; }
verify() { run env BASIC_ROOT="$R" "$SCRIPT" --verify v2.0.0 "$P" "$@" --names "$L"; }
fresh
verify
assert_rc 0 "a new checkout with the export is accepted"
assert_contains "$T_ERR" "$(find "$T_DIR/export" ! -type d | wc -l | tr -d ' ') files with the same path, mode and content" "and every file was compared"
git -C "$P" commit -q -m v1
verify HEAD
assert_rc 0 "so is the commit made from it"
differs() { # <description> <expected line> [<commit>]
	verify ${3:+"$3"}
	assert_rc 1 "$1 stops the publication"
	assert_contains "$T_ERR" "$2" "$1 is named"
	! grep -Eiq 'zz(machine|customer)|KEY=1' "$T_ERR" "$T_OUT" && pass "$1: no canary is printed" || fail "$1: no canary is printed"
	fresh
}
cp -R "$T_DIR/export" "$T_DIR/export.kept"
printf 'KEY=1\n' >"$T_DIR/export/.env"
fresh
rm -rf "$T_DIR/export" && cp -R "$T_DIR/export.kept" "$T_DIR/export"
differs 'a file that came into the export before it was copied' '.env: only in Git, not in the export'
printf 'more\n' >>"$T_DIR/export/README.md"
fresh
rm -rf "$T_DIR/export" && cp -R "$T_DIR/export.kept" "$T_DIR/export"
differs 'a file that was changed in the export before it was copied' 'README.md: other content or mode'
printf 'KEY=1\n' >"$P/.env" && git -C "$P" add -A --force
differs 'an environment file that lay in the checkout' '.env: only in Git, not in the export'
printf 'x\n' >"$P/zzcustomer.txt" && git -C "$P" add -A --force
differs 'a file with a forbidden name' '[name 2].txt: only in Git, not in the export'
printf 'more\n' >>"$P/README.md" && git -C "$P" add -A --force
differs 'a changed file' 'README.md: other content or mode'
git -C "$P" update-index --chmod=-x 'run me.sh'
differs 'a changed mode' 'run me.sh: other content or mode'
git -C "$P" rm -q --cached kept.log
differs 'a file that is missing' 'kept.log: only in the export, not in Git'
printf 'x\n' >"$P/left.txt" && git -C "$P" add left.txt && git -C "$P" commit -q -m v2 && git -C "$P" rm -q --cached left.txt
differs 'a commit that holds more than the index' 'left.txt: only in Git, not in the export' HEAD
run env BASIC_ROOT="$R" "$SCRIPT" --verify v9.9.9 "$P" --names "$L"
assert_rc 1 "without a release nothing is compared"
run env BASIC_ROOT="$R" "$SCRIPT" --verify v2.0.0 "$T_DIR/export" --names "$L"
assert_rc 1 "the export is not taken for a checkout"
run env BASIC_ROOT="$R" "$SCRIPT" --verify v1.0.0 "$P" --names "$L"
assert_rc 1 "another release is a difference"
printf 'zzmachine1\n' >"$R/a.txt" && git -C "$R" add -A && git -C "$R" commit -q -m private
mkdir "$T_DIR/tmp"
run env TMPDIR="$T_DIR/tmp" BASIC_ROOT="$R" "$SCRIPT" --verify HEAD "$P" --names "$L"
assert_contains "$T_ERR" 'a.txt:1: forbidden name' "a release with private content is refused by the comparison too"
assert_eq "" "$(ls -A "$T_DIR/tmp")" "the export of the comparison is removed again"
git -C "$R" reset -q --hard v1.0.0

echo "== a check that does not run is no green check"
mkdir -p "$T_DIR/stub"
printf '#!/bin/bash\nexit 1\n' >"$T_DIR/stub/gitleaks"
chmod +x "$T_DIR/stub/gitleaks"
run env PATH="$T_DIR/stub:$PATH" BASIC_ROOT="$R" "$SCRIPT" v1.0.0 "$T_DIR/none" --names "$L"
assert_rc 1 "a failing gitleaks refuses the export"
assert_contains "$T_ERR" "gitleaks did not end" "and says so"
[ -z "$(ls -A "$T_DIR/none" 2>/dev/null)" ] && pass "nothing is left behind" || fail "nothing is left behind"
# The scanner has to read every file of the tree.
printf '#!/bin/bash\necho 1 >&2\nexit 0\n' >"$T_DIR/stub/perl"
printf '#!/bin/bash\nexit 0\n' >"$T_DIR/stub/gitleaks"
chmod +x "$T_DIR/stub/perl"
run env PATH="$T_DIR/stub:$PATH" BASIC_ROOT="$R" "$SCRIPT" v1.0.0 "$T_DIR/none" --names "$L"
assert_rc 1 "a scan that skipped files refuses the export"
assert_contains "$T_ERR" "did not read every file" "and says so"

finish
