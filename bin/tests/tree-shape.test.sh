#!/bin/bash
# Tests for bin/check/tree-shape.sh (#1895): the tracked top level is an allow-list.
. "$(dirname "$0")/lib.sh"

export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_CEILING_DIRECTORIES="$T_DIR"
SCRIPT="$T_ROOT/bin/check/tree-shape.sh"
REPO="$T_DIR/repo"
mkdir -p "$REPO/bin/check" "$REPO/backend" "$REPO/frontend"
git -C "$REPO" init -q
printf '# comment\n\nREADME.md\nbackend\nbin\nfrontend\ndocker-compose.*.yml\n' >"$REPO/bin/check/tree-shape.allow"
printf 'x\n' >"$REPO/README.md"
printf 'x\n' >"$REPO/backend/a.php"
printf 'x\n' >"$REPO/docker-compose.php.yml"
git -C "$REPO" add -A

BASIC_ROOT="$REPO" run "$SCRIPT"
assert_rc 0 "permitted entries and a pattern family pass"
assert_contains "$T_OUT" "tree-shape: ok" "success is reported"

mkdir -p "$REPO/stray-XXXXXX"
printf 'x\n' >"$REPO/stray-XXXXXX/a.js"
BASIC_ROOT="$REPO" run "$SCRIPT"
assert_rc 0 "an untracked directory is not a tracked entry"
git -C "$REPO" add stray-XXXXXX/a.js
BASIC_ROOT="$REPO" run "$SCRIPT"
assert_rc 1 "an added stray-XXXXXX/a.js fails"
assert_contains "$T_ERR" "Unexpected top-level entry: stray-XXXXXX" "the message names the entry"
assert_contains "$T_ERR" "Allowed:" "the message shows the list"
assert_contains "$T_ERR" "  docker-compose.*.yml" "the list holds the pattern"

git -C "$REPO" -c user.name=t -c user.email=t@example.invalid commit -q -m stray
BASIC_ROOT="$REPO" GIT_DIR="$REPO/.git" run "$SCRIPT" --rev HEAD
assert_rc 1 "--rev reads the tree of a commit and refuses the entry"
assert_contains "$T_ERR" "Unexpected top-level entry: stray-XXXXXX" "--rev names the entry"

printf 'stray-XXXXXX\n' >>"$REPO/bin/check/tree-shape.allow"
git -C "$REPO" add -A
git -C "$REPO" -c user.name=t -c user.email=t@example.invalid commit -q -m allow
BASIC_ROOT="$REPO" GIT_DIR="$REPO/.git" run "$SCRIPT" --rev HEAD
assert_rc 0 "a deliberate line on the list permits the entry"

# --- fail closed (#1895 review): an unwritable TMPDIR, a failing git and a broken list never print ok ---------------
git -C "$REPO" -c user.name=t -c user.email=t@example.invalid commit -q --allow-empty -m noop
printf 'x\n' >"$REPO/stray2"
git -C "$REPO" add stray2
for sh in /bin/bash bash; do
	BASIC_ROOT="$REPO" TMPDIR="$T_DIR/does-not-exist" run "$sh" "$SCRIPT"
	assert_rc 1 "$sh with an unwritable TMPDIR still refuses a stray entry"
	assert_not_contains "$T_OUT" "tree-shape: ok" "$sh with an unwritable TMPDIR prints no ok"
done
BASIC_ROOT="$REPO" GIT_DIR="$REPO/.git" TMPDIR="$T_DIR/does-not-exist" run /bin/bash "$SCRIPT" --rev HEAD
assert_rc 0 "--rev needs no temporary file (the committed tree is on the list)"
mkdir -p "$T_DIR/gitfail"
printf '#!/bin/bash\nexit 2\n' >"$T_DIR/gitfail/git"
chmod +x "$T_DIR/gitfail/git"
BASIC_ROOT="$REPO" PATH="$T_DIR/gitfail:$PATH" run bash "$SCRIPT"
assert_rc 1 "a failing git fails the guard"
assert_not_contains "$T_OUT" "tree-shape: ok" "a failing git prints no ok"
printf '# only a comment\n' >"$T_DIR/empty.allow"
BASIC_ROOT="$REPO" TREE_SHAPE_ALLOW="$T_DIR/empty.allow" run bash "$SCRIPT"
assert_rc 1 "an empty list fails"
git -C "$REPO" rm -q --cached stray2
rm -f "$REPO/stray2"

# --- a build-out keeps its own entries in a project list that a starter update does not overwrite -----------------
printf 'x\n' >"$REPO/own-entry"
git -C "$REPO" add own-entry
BASIC_ROOT="$REPO" run bash "$SCRIPT"
assert_rc 1 "a project entry is refused without the project list"
printf 'own-entry\n' >"$REPO/bin/check/tree-shape.project.allow"
BASIC_ROOT="$REPO" run bash "$SCRIPT"
assert_rc 0 "the project list permits it"

mkdir -p "$T_DIR/fixture"
git -C "$T_DIR/fixture" init -q
printf 'x\n' >"$T_DIR/fixture/anything"
git -C "$T_DIR/fixture" add anything
BASIC_ROOT="$T_DIR/fixture" run "$SCRIPT"
assert_rc 0 "a repository without a list is skipped"
assert_contains "$T_OUT" "SKIP tree-shape" "the skip is reported"

BASIC_ROOT="$T_ROOT" run "$SCRIPT"
assert_rc 0 "the real repository passes"

finish
