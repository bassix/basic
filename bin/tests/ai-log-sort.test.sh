#!/bin/bash
# Tests for bin/ai-log-sort.sh (issue #2704): preview, backup check, move, comparison, a second and an interrupted run.
. "$(dirname "$0")/lib.sh"

SCRIPT="$T_ROOT/bin/ai-log-sort.sh"
export BASIC_ROOT="$T_DIR/root"
export AI_LOG_DIR="$T_DIR/log"
STATE="$BASIC_ROOT/.cache/ai-log-sort"
BACKUP="$T_DIR/backup"
git init -q "$BASIC_ROOT"
mkdir -p "$AI_LOG_DIR/2026/10/23" "$AI_LOG_DIR/archive"
A=20261024-101500-adam-claude-code.md
B=20261102-090000-claude-code-adam-2.md
NEW=20261023-080000-adam-codex.md
for name in "$A" "$B"; do printf 'entry %s\n' "$name" >"$AI_LOG_DIR/$name"; done
printf 'new\n' >"$AI_LOG_DIR/2026/10/23/$NEW"
printf 'readme\n' >"$AI_LOG_DIR/README.md"
printf '{}\n' >"$AI_LOG_DIR/ollama-crew.jsonl"
printf 'note\n' >"$AI_LOG_DIR/note.md"
printf 'x\n' >"$AI_LOG_DIR/20261399-101500-a-b.md"
printf 'x\n' >"$AI_LOG_DIR/20261223-120000-notes.md"
ln -s "$A" "$AI_LOG_DIR/20261025-101500-link-link.md"
tree() { (cd "$AI_LOG_DIR" && find . -type f -o -type l | LC_ALL=C sort); }
before=$(tree)

run "$SCRIPT"
assert_rc 0 "preview succeeds"
assert_contains "$T_OUT" '2026-10: 1' "preview counts October"
assert_contains "$T_OUT" '2026-11: 1' "preview counts November"
assert_contains "$T_OUT" 'To move: 2' "preview total"
assert_contains "$T_OUT" 'Stays, symbolic link (1): 20261025-101500-link-link.md' "a link is named"
assert_contains "$T_OUT" 'Stays, foreign file or name without a date (3): 20261223-120000-notes.md, 20261399-101500-a-b.md, note.md' "foreign files are named"
assert_contains "$T_OUT" 'Stays, foreign folder (1): archive' "a foreign folder is named"
assert_contains "$T_OUT" 'Stays, belongs at the top (2): README.md, ollama-crew.jsonl' "the top files are named"
assert_eq "$before" "$(tree)" "preview changes nothing"
[ ! -e "$STATE" ] && pass "preview writes no manifest" || fail "preview writes no manifest" "$STATE"

run "$SCRIPT" --apply
assert_rc 2 "--apply without --backup is refused"
run "$SCRIPT" --apply --backup "$AI_LOG_DIR"
assert_rc 1 "the log folder is not its own backup"
mkdir -p "$BACKUP"
cp "$AI_LOG_DIR/$A" "$BACKUP/"
run "$SCRIPT" --apply --backup "$BACKUP"
assert_rc 1 "a backup without every file is refused"
assert_contains "$T_ERR" "does not hold 1 of 2 files" "the refusal counts the missing files"
printf 'short\n' >"$BACKUP/$B"
run "$SCRIPT" --apply --backup "$BACKUP"
assert_rc 1 "a backup with another size is refused"
tr 'e' 'E' <"$AI_LOG_DIR/$B" >"$BACKUP/$B"
run "$SCRIPT" --apply --backup "$BACKUP"
assert_rc 1 "a backup with the same size and other content is refused"
assert_contains "$T_ERR" "does not hold 1 of 2 files with the same content" "the content is compared"
rm -f "$BACKUP/$B"
ln -s "$AI_LOG_DIR/$B" "$BACKUP/$B"
run "$SCRIPT" --apply --backup "$BACKUP"
assert_rc 1 "a link in the backup is no copy"
rm -f "$BACKUP/$B"
assert_eq "$before" "$(tree)" "a refused run moves nothing"

cp "$AI_LOG_DIR/$B" "$BACKUP/$B"
run "$SCRIPT" --apply --backup "$BACKUP"
assert_rc 0 "apply succeeds"
assert_contains "$T_OUT" 'Moved and compared: 2 files' "apply compares every file"
assert_file "$AI_LOG_DIR/2026/10/24/$A" "October entry in its day folder"
assert_file "$AI_LOG_DIR/2026/11/02/$B" "November entry in its day folder"
[ ! -e "$AI_LOG_DIR/$A" ] && [ ! -e "$AI_LOG_DIR/$B" ] && pass "nothing left at the top" || fail "nothing left at the top" "$(tree)"
assert_eq "entry $B" "$(cat "$AI_LOG_DIR/2026/11/02/$B")" "content as before"
assert_file "$AI_LOG_DIR/note.md" "a foreign file stays"
[ -L "$AI_LOG_DIR/20261025-101500-link-link.md" ] && pass "a link stays" || fail "a link stays" "$(tree)"
manifest=$(find "$STATE" -name 'manifest-*.verified' | head -n 1)
assert_contains "$manifest" "$A	$(wc -c <"$AI_LOG_DIR/2026/10/24/$A" | tr -d ' ')	" "the manifest holds name and size"
grep -Eq "^$B	[0-9]+	[0-9a-f]{64}$" "$manifest" && pass "the manifest holds the checksum" || fail "the manifest holds the checksum" "$(cat "$manifest")"

sorted=$(tree)
run "$SCRIPT" --apply --backup "$BACKUP"
assert_rc 0 "a second run succeeds"
assert_contains "$T_OUT" 'Nothing to sort.' "a second run does nothing"
assert_eq "$sorted" "$(tree)" "a second run changes nothing"
assert_eq 1 "$(count_files "$STATE" 'manifest-*')" "a second run writes no manifest"

# An interrupted run: its manifest is left, one file is moved and one is not.
mv "$AI_LOG_DIR/2026/11/02/$B" "$AI_LOG_DIR/$B"
cp "$manifest" "$STATE/manifest-20261103-000000-1.tsv"
run "$SCRIPT" --apply --backup "$BACKUP"
assert_rc 0 "an interrupted run is started again"
assert_contains "$T_OUT" 'Earlier run compared: 2 files' "the earlier manifest is compared"
assert_contains "$T_OUT" 'Moved and compared: 1 files' "the rest is moved"
assert_eq "$sorted" "$(tree)" "the same result as without the interruption"

cp "$manifest" "$STATE/manifest-20261104-000000-1.tsv"
printf 'changed\n' >>"$AI_LOG_DIR/2026/10/24/$A"
run "$SCRIPT" --apply --backup "$BACKUP"
assert_rc 1 "a difference ends with an error"
assert_contains "$T_ERR" "1 of 2 files differ" "the difference is counted"
assert_contains "$T_ERR" "$A" "the file is named"
rm -f "$STATE/manifest-20261104-000000-1.tsv"

# A name in both places is never overwritten.
printf 'other\n' >"$AI_LOG_DIR/$A"
cp "$AI_LOG_DIR/$A" "$BACKUP/$A"
run "$SCRIPT" --apply --backup "$BACKUP"
assert_rc 1 "a name in both places ends with an error"
assert_eq other "$(cat "$AI_LOG_DIR/$A")" "the file at the top is kept"
assert_contains "$AI_LOG_DIR/2026/10/24/$A" "changed" "the file in the day folder is kept"

# What happens between the steps of a move: the module runs with one call of the system changed.
# race <case> <root of a fresh log>
race() {
	mkdir -p "$2/log" "$2/backup"
	printf 'first\n' >"$2/log/$A"
	printf 'second\n' >"$2/log/$B"
	cp "$2/log/$A" "$2/log/$B" "$2/backup/"
	python3 - "$T_ROOT/bin/lib" "$1" "$2" <<'PY' >"$T_OUT" 2>"$T_ERR"
import importlib.util, os, sys
from pathlib import Path
lib, case, root = sys.argv[1], sys.argv[2], Path(sys.argv[3])
sys.path.insert(0, lib)
spec = importlib.util.spec_from_file_location("sort", Path(lib) / "ai-log-sort.py")
sort = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sort)
link, rename, fsync = os.link, os.rename, os.fsync

def appears(source, target, **options):
    if Path(source).name.startswith("20261024"):
        with os.fdopen(os.open(target, os.O_WRONLY | os.O_CREAT, dir_fd=options["dst_dir_fd"]), "w") as stream:
            stream.write("foreign\n")
    link(source, target, **options)

def stopped(*arguments, **options):
    raise KeyboardInterrupt

# taken <path>: the call that retires the top name of the October entry.
def taken(path):
    return Path(path) == root / "log" / "20261024-101500-adam-claude-code.md"

def swap(path):
    Path(path).with_name("draft").write_text("replacement\n")
    os.replace(Path(path).with_name("draft"), path)

def replaced(source, target, **options):
    if taken(source):
        swap(source)
    rename(source, target, **options)

def replaced_twice(source, target, **options):
    first = taken(source)
    replaced(source, target, **options)
    if first:
        Path(source).write_text("third\n")

def stopped_after(source, target, **options):
    rename(source, target, **options)
    if taken(source):
        raise KeyboardInterrupt

def refused(source, target, **options):
    if Path(source).name.startswith("20261024"):
        raise PermissionError(1, "Operation not permitted")
    link(source, target, **options)

def fails_once(source, target, seen=[], **options):
    if taken(source) and not seen:
        seen.append(source)
        raise PermissionError(1, "Operation not permitted")
    rename(source, target, **options)

write = sort.write_manifest

# The year folder becomes a link after every check and before the first move.
def late(*arguments):
    name = write(*arguments)
    (root / "outside").mkdir()
    os.symlink(root / "outside", root / "log" / "2026")
    return name

unlink = os.unlink

# The stop between a link and its unlink: of the draft, the verified manifest or a file put back to the top.
def between(suffix):
    def stop(path, **options):
        if str(path).endswith(suffix):
            raise KeyboardInterrupt
        unlink(path, **options)
    return stop

cases = {"draft": ("unlink", between(".tsv.tmp")), "verified": ("unlink", between(".tsv")),
         "appears": ("link", appears), "interrupted": ("rename", stopped), "refused": ("link", refused),
         "leftover": ("rename", fails_once), "replaced": ("rename", replaced), "twice": ("rename", replaced_twice),
         "staged": ("rename", stopped_after), "manifest": ("fsync", stopped)}
if case == "late":
    sort.write_manifest = late
else:
    setattr(os, *cases[case])
sys.argv = ["sort", str(root / "log"), str(root / "state"), r"[0-9]{8}-[0-9]{6}-[a-z0-9]+(-[a-z0-9]+)+\.md",
            "--apply", "--backup", str(root / "backup")]
try:
    sort.main()
except KeyboardInterrupt:
    sys.exit(130)
PY
	T_RC=$?
}
# again <root> runs the real script on that log.
again() {
	[ -e "$1/repo" ] || {
		git init -q "$1/repo"
		[ ! -d "$1/state" ] || { mkdir -p "$1/repo/.cache" && mv "$1/state" "$1/repo/.cache/ai-log-sort"; }
	}
	AI_LOG_DIR="$1/log" BASIC_ROOT="$1/repo" run "$SCRIPT" --apply --backup "$1/backup"
}
# holds <root> <text>: the number of files under the log with exactly this line.
holds() {
	grep -rlx "$2" "$1/log" | wc -l | tr -d ' '
}

R="$T_DIR/appears"
race appears "$R"
assert_rc 1 "a target that appears between check and move ends with an error"
assert_eq foreign "$(cat "$R/log/2026/10/24/$A")" "the file that appeared is not replaced"
assert_eq first "$(cat "$R/log/$A")" "the source stays"
assert_contains "$T_ERR" "Not moved: $A (another file is at the target)" "the conflict is named"
assert_contains "$T_ERR" "1 of 2 files were not moved" "and counted"
assert_eq 1 "$(count_files "$R/state" 'manifest-*.tsv')" "the manifest stays open"

R="$T_DIR/refused"
race refused "$R"
assert_rc 1 "a move that is not permitted ends with an error"
assert_contains "$T_ERR" "Not moved: $A (Operation not permitted)" "the file is named"
assert_eq 1 "$(count_files "$R/state" 'manifest-*.tsv')" "a file left at the top is no verified move"
assert_file "$R/log/2026/11/02/$B" "the others are moved"

R="$T_DIR/interrupted"
race interrupted "$R"
assert_rc 130 "interrupted between link and unlink"
[ "$R/log/$A" -ef "$R/log/2026/10/24/$A" ] && pass "one file under two names" || fail "one file under two names" "$(find "$R/log")"
again "$R"
assert_rc 0 "the next run finishes it"
[ ! -e "$R/log/$A" ] && pass "the old name is gone" || fail "the old name is gone" "$(find "$R/log")"
assert_eq first "$(cat "$R/log/2026/10/24/$A")" "with the content of before"
assert_eq 0 "$(count_files "$R/repo/.cache/ai-log-sort" 'manifest-*.tsv')" "no manifest stays open"
assert_eq "" "$(cat "$T_ERR")" "and reports no failure"

R="$T_DIR/leftover"
race leftover "$R"
assert_rc 0 "the final comparison finishes a second name that is left"
[ ! -e "$R/log/$A" ] && pass "one name per file" || fail "one name per file" "$(find "$R/log")"

R="$T_DIR/replaced"
race replaced "$R"
assert_rc 1 "a source replaced between link and rename ends with an error"
assert_eq replacement "$(cat "$R/log/$A")" "the replacement is back at the top"
assert_eq first "$(cat "$R/log/2026/10/24/$A")" "and the file of before is in its day folder"
assert_contains "$T_ERR" "Put back: $A was replaced while moving" "the replacement is named"
assert_eq 1 "$(count_files "$R/state" 'manifest-*.tsv')" "the manifest of a replaced source stays open"

R="$T_DIR/twice"
race twice "$R"
assert_rc 1 "a top name that is taken again ends with an error"
assert_eq third "$(cat "$R/log/$A")" "the newest file keeps the top name"
assert_eq 1 "$(holds "$R" replacement)" "the replacement is kept"
assert_eq 1 "$(holds "$R" first)" "the file of before is kept"
kept=$(grep -rlx replacement "$R/log/.receipt-staging")
assert_contains "$T_ERR" "Kept: $kept" "the path of the kept file is named"
again "$R"
assert_rc 1 "the next run keeps it and says so"
assert_eq 1 "$(holds "$R" replacement)" "still there"

R="$T_DIR/staged"
race staged "$R"
assert_rc 130 "interrupted after the rename"
assert_eq 1 "$(count_files "$R/log/.receipt-staging" 'sort-*')" "the staged name is left"
again "$R"
assert_rc 0 "the next run settles the leftover"
assert_eq "" "$(find "$R/log/.receipt-staging" -type f)" "nothing left in the staging"
assert_eq first "$(cat "$R/log/2026/10/24/$A")" "the file is in its day folder"

# A staged file that is not the one in a day folder goes back to the top and is sorted like any other.
R="$T_DIR/foreign-staged"
mkdir -p "$R/log/.receipt-staging/sort-1" "$R/backup"
printf 'staged\n' >"$R/log/.receipt-staging/sort-1/$A"
cp "$R/log/.receipt-staging/sort-1/$A" "$R/backup/"
again "$R"
assert_rc 0 "a leftover without a second name is put back and sorted"
assert_eq staged "$(cat "$R/log/2026/10/24/$A")" "with its content"

R="$T_DIR/manifest"
race manifest "$R"
assert_rc 130 "interrupted while the manifest is written"
assert_eq 1 "$(count_files "$R/state" 'manifest-*.tsv.tmp')" "only the draft is left"
assert_eq 0 "$(count_files "$R/state" 'manifest-*.tsv')" "no manifest was published"
assert_file "$R/log/$A" "nothing was moved"
again "$R"
assert_rc 0 "a normal run succeeds afterwards"
assert_eq 1 "$(count_files "$R/repo/.cache/ai-log-sort" 'manifest-*.tsv.tmp')" "the draft stays"
assert_contains "$T_OUT" "Unpublished drafts left in" "and is named"

NAME='[0-9]{8}-[0-9]{6}-[a-z0-9]+(-[a-z0-9]+)+\.md'
# Canaries: a folder of ours that is a link is never read, cleaned or written through.
# canary <root> <staging|run>: an empty sort-1 and a file `next` outside, linked into the log.
canary() {
	mkdir -p "$1/log" "$1/backup" "$1/outside/sort-1" "$1/keys"
	printf 'foreign\n' >"$1/outside/next"
	printf 'first\n' >"$1/log/$A"
	cp "$1/log/$A" "$1/backup/"
	if [ "$2" = staging ]; then
		ln -s "$1/outside" "$1/log/.receipt-staging"
	else
		mkdir "$1/log/.receipt-staging"
		ln -s "$1/outside" "$1/log/.receipt-staging/sort-2"
	fi
}
untouched() {
	assert_eq foreign "$(cat "$1/outside/next")" "$2: the file outside is unchanged"
	[ -d "$1/outside/sort-1" ] && pass "$2: the folder outside is left" || fail "$2: the folder outside is left"
	assert_eq 2 "$(find "$1/outside" -mindepth 1 | wc -l | tr -d ' ')" "$2: nothing was added outside"
}
receipt() {
	printf 'body\n' >"$1/body"
	run python3 "$T_ROOT/bin/lib/journal-receipt.py" "$1/log" "$1/keys/marker" 20261102-090000-a-b "$1/body" alias prompt "$NAME"
}
for linked in staging run; do
	R="$T_DIR/canary-$linked"
	canary "$R" "$linked"
	run env AI_LOG_DIR="$R/log" BASIC_ROOT="$R/repo" "$SCRIPT"
	assert_rc 1 "linked $linked: the preview ends with an error"
	assert_contains "$T_ERR" "has to be a real folder" "linked $linked: and says why"
	untouched "$R" "linked $linked, preview"
	again "$R"
	assert_rc 1 "linked $linked: --apply ends with an error"
	assert_contains "$T_ERR" "has to be a real folder" "linked $linked: and says why"
	assert_file "$R/log/$A" "linked $linked: nothing was moved"
	untouched "$R" "linked $linked, apply"
	receipt "$R"
	if [ "$linked" = staging ]; then
		assert_rc 1 "linked staging: a receipt ends with an error"
		assert_contains "$T_ERR" "has to be a real folder" "linked staging: and says why"
	else
		assert_rc 0 "a receipt does not use the run folders"
	fi
	untouched "$R" "linked $linked, receipt"
done

# What is left under the name of the receipt's slot is removed as a name, never written into.
R="$T_DIR/slot"
mkdir -p "$R/log/.receipt-staging" "$R/keys"
printf 'foreign\n' >"$R/file"
ln "$R/file" "$R/log/.receipt-staging/next"
receipt "$R"
assert_rc 0 "a receipt with a second name of a foreign file in its slot"
assert_eq foreign "$(cat "$R/file")" "leaves that file unchanged"

# Staged names get the checks of the scan: the full pattern, and a regular file that is not followed.
R="$T_DIR/foreign-names"
S="$R/log/.receipt-staging/sort-1"
mkdir -p "$S/$B" "$R/backup"
printf 'notes\n' >"$S/20261223-120000-notes.md"
printf 'target\n' >"$R/target"
ln -s "$R/target" "$S/$A"
again "$R"
assert_rc 1 "foreign staged names end the run with an error"
for name in 20261223-120000-notes.md "$A" "$B"; do
	[ -e "$S/$name" ] && pass "$name stays staged" || fail "$name stays staged"
	assert_contains "$T_ERR" "sort-1/$name" "$name is named"
	[ ! -e "$R/log/$name" ] && [ ! -L "$R/log/$name" ] && pass "$name is not linked to the top" || fail "$name is not linked to the top"
done

# The state folder, its lock and its manifests are never followed.
# state_canary <root>: one entry to move, a repository and a folder outside.
state_canary() {
	mkdir -p "$1/log" "$1/backup" "$1/outside"
	printf 'first\n' >"$1/log/$A"
	cp "$1/log/$A" "$1/backup/"
	git init -q "$1/repo"
	mkdir -p "$1/repo/.cache"
}
refused_state() {
	again "$1"
	assert_rc 1 "$2 ends with an error"
	assert_contains "$T_ERR" "has to be a" "$2: and says why"
	assert_file "$1/log/$A" "$2: nothing was moved"
}
R="$T_DIR/linked-state"
state_canary "$R"
printf 'draft\n' >"$R/outside/manifest-1.tsv.tmp"
ln -s "$R/outside" "$R/repo/.cache/ai-log-sort"
refused_state "$R" "a linked state folder"
assert_eq draft "$(cat "$R/outside/manifest-1.tsv.tmp")" "the draft behind the link survives"
assert_eq 1 "$(find "$R/outside" -mindepth 1 | wc -l | tr -d ' ')" "nothing was added behind the link"
R="$T_DIR/linked-lock"
state_canary "$R"
mkdir "$R/repo/.cache/ai-log-sort"
ln -s "$R/outside/lock" "$R/repo/.cache/ai-log-sort/lock"
refused_state "$R" "a linked lock"
[ ! -e "$R/outside/lock" ] && pass "no lock behind the link" || fail "no lock behind the link"
R="$T_DIR/linked-manifest"
state_canary "$R"
mkdir "$R/repo/.cache/ai-log-sort"
printf '%s\t1\tx\n' "$A" >"$R/outside/manifest"
ln -s "$R/outside/manifest" "$R/repo/.cache/ai-log-sort/manifest-1.tsv"
refused_state "$R" "a linked manifest"
R="$T_DIR/verified-taken"
state_canary "$R"
mkdir "$R/repo/.cache/ai-log-sort"
: >"$R/repo/.cache/ai-log-sort/manifest-1.tsv"
printf 'earlier\n' >"$R/repo/.cache/ai-log-sort/manifest-1.verified"
again "$R"
assert_rc 1 "a .verified name that is taken ends with an error"
assert_eq earlier "$(cat "$R/repo/.cache/ai-log-sort/manifest-1.verified")" "and is not replaced"

R="$T_DIR/late"
race late "$R"
assert_rc 1 "a year folder that becomes a link during the run ends with an error"
assert_eq 0 "$(find "$R/outside" -mindepth 1 | wc -l | tr -d ' ')" "nothing is written behind it"
assert_file "$R/log/$A" "the file stays at the top"

# The receipt: its state folder, keys, lock and marker are never followed, nor a linked day folder.
for linked in state keys lock; do
	R="$T_DIR/receipt-$linked"
	mkdir -p "$R/log" "$R/outside"
	case "$linked" in
	state) mkdir "$R/outside/keys" && ln -s "$R/outside" "$R/state" ;;
	keys) mkdir "$R/state" && ln -s "$R/outside" "$R/state/keys" ;;
	lock) mkdir -p "$R/state/keys" && ln -s "$R/outside/lock" "$R/state/.receipt-publish.lock" ;;
	esac
	before=$(find "$R/outside" | sort)
	printf 'body\n' >"$R/body"
	run python3 "$T_ROOT/bin/lib/journal-receipt.py" "$R/log" "$R/state/keys/marker" 20261102-090000-a-b "$R/body" alias prompt "$NAME"
	assert_rc 1 "a receipt refuses a linked $linked"
	assert_contains "$T_ERR" "has to be a" "linked $linked: and says why"
	assert_eq "$before" "$(find "$R/outside" | sort)" "linked $linked: nothing written outside"
done
R="$T_DIR/receipt-day"
mkdir -p "$R/log" "$R/keys" "$R/outside"
ln -s "$R/outside" "$R/log/2026"
receipt "$R"
assert_rc 0 "a receipt with a linked year folder"
assert_file "$R/log/20261102-090000-a-b-marker.md" "goes to the top"
assert_eq 0 "$(find "$R/outside" -mindepth 1 | wc -l | tr -d ' ')" "and not behind the link"

for stop in draft verified; do
	R="$T_DIR/between-$stop"
	race "$stop" "$R"
	assert_rc 130 "stopped between the link and the unlink: $stop"
	again "$R"
	assert_rc 0 "$stop: a normal run ends with success"
	assert_eq 0 "$(count_files "$R/repo/.cache/ai-log-sort" 'manifest-*.tsv')" "$stop: no open name stays"
	assert_eq first "$(cat "$R/log/2026/10/24/$A")" "$stop: the file is in its day folder"
done

# Stopped between putting a staged file back and dropping its staged name.
R="$T_DIR/between-back"
mkdir -p "$R/log/.receipt-staging/sort-1" "$R/backup"
printf 'staged\n' >"$R/log/.receipt-staging/sort-1/$A"
ln "$R/log/.receipt-staging/sort-1/$A" "$R/log/$A"
cp "$R/log/$A" "$R/backup/"
again "$R"
assert_rc 0 "a file that is back at the top and still staged is settled"
assert_eq "" "$(find "$R/log/.receipt-staging" -type f)" "nothing left in the staging"
assert_eq staged "$(cat "$R/log/2026/10/24/$A")" "and it is sorted"

# The log folder as a link: preview and --apply see the entry at the top and the one in its day folder.
R="$T_DIR/linked-root"
mkdir -p "$R/volume/2026/11/02" "$R/backup"
printf 'first\n' >"$R/volume/$A"
printf 'second\n' >"$R/volume/2026/11/02/$B"
cp "$R/volume/$A" "$R/backup/"
ln -s "$R/volume" "$R/log"
AI_LOG_DIR="$R/log" BASIC_ROOT="$R" run "$SCRIPT"
assert_contains "$T_OUT" 'To move: 1' "linked log folder: the preview finds the entry at the top"
again "$R"
assert_eq '0 first second' "$T_RC $(cat "$R/volume/2026/10/24/$A" "$R/volume/2026/11/02/$B" | tr '\n' ' ' | sed 's/ $//')" \
	"linked log folder: --apply moves it beside the one in its day folder"

finish
