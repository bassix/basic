#!/bin/bash
# Tests for bin/changelog-assemble.sh and bin/check/changelog-fragment.sh (#1075).
. "$(dirname "$0")/lib.sh"

ASSEMBLE="$T_ROOT/bin/changelog-assemble.sh"
CHECK="$T_ROOT/bin/check/changelog-fragment.sh"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_CEILING_DIRECTORIES="$T_DIR"

fresh() {
	R="$T_DIR/repo"
	rm -rf "$R"
	mkdir -p "$R/changelog.d"
	printf '# Changelog\n\n## [Unreleased]\n\n### Changed\n\n- Old entry (#5).\n\n## [1.0.0] - 2026-01-01\n\n### Added\n\n- First (#1).\n' >"$R/CHANGELOG.md"
	printf -- '- Second fix (#20).\n' >"$R/changelog.d/20.fixed.md"
	printf -- '- Added ten (#10).\n- Added ten b (#10).\n' >"$R/changelog.d/10.added.md"
	printf -- '- Added nine (#9).' >"$R/changelog.d/9.added.md"
	printf -- '- First fix (#3).\n' >"$R/changelog.d/3.fixed.md"
	printf -- '- Run the migration (#30).\n' >"$R/changelog.d/30.upgrade.md"
	printf 'Intro sentence.\n' >"$R/changelog.d/_intro.md"
	printf '# readme\n' >"$R/changelog.d/README.md"
}

# --- dry run changes nothing -----------------------------------------------------------------------------------
fresh
BASIC_ROOT="$R" run "$ASSEMBLE" v1.1.0 --date 2026-02-02 --dry-run
assert_rc 0 "dry run succeeds"
assert_contains "$T_OUT" '## [1.1.0] - 2026-02-02' "dry run prints the heading"
assert_eq 7 "$(count_files "$R/changelog.d" '*.md')" "dry run keeps the fragments"
assert_not_contains "$R/CHANGELOG.md" '1.1.0' "dry run leaves CHANGELOG.md alone"

# --- assemble --------------------------------------------------------------------------------------------------
BASIC_ROOT="$R" run "$ASSEMBLE" 1.1.0 --date 2026-02-02
assert_rc 0 "assemble succeeds"
expected="$T_DIR/expected"
cat >"$expected" <<'X'
# Changelog

## [Unreleased]

## [1.1.0] - 2026-02-02

Intro sentence.

### Added

- Added nine (#9).
- Added ten (#10).
- Added ten b (#10).

### Changed

- Old entry (#5).

### Fixed

- First fix (#3).
- Second fix (#20).

### Upgrade notes

- Run the migration (#30).

## [1.0.0] - 2026-01-01

### Added

- First (#1).
X
if diff -u "$expected" "$R/CHANGELOG.md" >"$T_DIR/diff"; then pass "section order, numeric sort, intro, old entries"; else fail "section content" "$(head -c 600 "$T_DIR/diff")"; fi
assert_eq 1 "$(count_files "$R/changelog.d" '*.md')" "fragments and intro deleted, README kept"

# --- second run refuses ----------------------------------------------------------------------------------------
cp "$R/CHANGELOG.md" "$T_DIR/after"
printf -- '- Late (#40).\n' >"$R/changelog.d/40.added.md"
BASIC_ROOT="$R" run "$ASSEMBLE" v1.1.0
assert_rc 1 "an existing version is refused"
assert_contains "$T_ERR" 'already has a section' "reason named"
cmp -s "$T_DIR/after" "$R/CHANGELOG.md" && pass "refusal changes nothing" || fail "refusal changes nothing"

# --- loose text under [Unreleased] is refused, not dropped ------------------------------------------------------
for loose in 'An intro paragraph.' '- A loose bullet (#7).'; do
	fresh
	printf '# Changelog\n\n## [Unreleased]\n\n%s\n\n### Fixed\n\n- Kept (#4).\n' "$loose" >"$R/CHANGELOG.md"
	cp "$R/CHANGELOG.md" "$T_DIR/loose"
	BASIC_ROOT="$R" run "$ASSEMBLE" v1.1.0
	assert_rc 1 "loose text refused: $loose"
	assert_contains "$T_ERR" "$loose" "the line is named"
	cmp -s "$T_DIR/loose" "$R/CHANGELOG.md" && pass "nothing changed" || fail "nothing changed"
done
fresh
printf '# Changelog\n\n## [Unreleased]\n\n### Added\n\n- Old twelve (#12).\n' >"$R/CHANGELOG.md"
BASIC_ROOT="$R" run "$ASSEMBLE" v1.1.0
assert_contains "$R/CHANGELOG.md" '- Added nine (#9).
- Added ten (#10).
- Added ten b (#10).
- Old twelve (#12).' "carried-over entries sort with the fragments"

# --- no fragments, bad names ------------------------------------------------------------------------------------
rm -f "$R/changelog.d/40.added.md"
BASIC_ROOT="$R" run "$ASSEMBLE" v1.2.0
assert_rc 1 "no fragments is refused"
assert_contains "$T_ERR" 'no changelog fragments' "no-fragments reason"
printf -- '- x\n' >"$R/changelog.d/oops.md"
BASIC_ROOT="$R" run "$ASSEMBLE" v1.2.0
assert_rc 1 "a misnamed fragment is refused"
BASIC_ROOT="$R" run "$ASSEMBLE" 1.2
assert_rc 1 "a malformed version is refused"

# --- a fragment without a bullet gets one on its first line (#1260) ------------------------------------------------
fresh
printf 'Bare entry (#50).\n  continued here.\n' >"$R/changelog.d/50.added.md"
BASIC_ROOT="$R" run "$ASSEMBLE" v1.1.0 --date 2026-02-02 --dry-run
assert_contains "$T_OUT" '- Bare entry (#50).
  continued here.' "the first line of a bare fragment gets a bullet, the continuation stays"
assert_contains "$T_OUT" '- Added nine (#9).' "a bulleted fragment is unchanged"
assert_not_contains "$T_OUT" '- - ' "no double bullet"

# A bad upgrade note must leave both histories and all fragments intact.
fresh
mkdir -p "$R/upgrading.d"
printf '# Upgrading\n\n## [1.1.0] - 2026-01-01\n' >"$R/UPGRADING.md"
printf '### Steps\n' >"$R/upgrading.d/bad.md"
BASIC_ROOT="$R" run "$ASSEMBLE" v1.2.0
assert_rc 1 "invalid upgrade filename refused"
mv "$R/upgrading.d/bad.md" "$R/upgrading.d/30.upgrade.md"
BASIC_ROOT="$R" run "$ASSEMBLE" v1.1.0
assert_rc 1 "duplicate upgrade version refused"
assert_not_contains "$R/CHANGELOG.md" '1.1.0' "duplicate leaves changelog alone"
assert_file "$R/upgrading.d/30.upgrade.md" "upgrade fragment retained"
assert_file "$R/changelog.d/30.upgrade.md" "changelog fragment retained"

# --- fragment check ---------------------------------------------------------------------------------------------
G="$T_DIR/git"
rm -rf "$G"
mkdir -p "$G/backend/src" "$G/backend/tests"
git -C "$G" init -q -b develop
git -C "$G" config user.email t@t
git -C "$G" config user.name t
mkdir -p "$G/changelog.d" "$G/upgrading.d"
echo '### Existing instructions' >"$G/upgrading.d/8.upgrade.md"
echo '- Upgrade (#8).' >"$G/changelog.d/8.upgrade.md"
echo a >"$G/backend/src/a.php"
git -C "$G" add -A
git -C "$G" commit -qm base
git -C "$G" update-ref refs/remotes/origin/develop HEAD
git -C "$G" remote add origin "$G"
check() { BASIC_ROOT="$G" GITHUB_HEAD_REF=${1:-feature/1-x} run "$CHECK" develop; }

git -C "$G" checkout -q -b feature/1-x
echo b >>"$G/backend/src/a.php"
git -C "$G" commit -qam code
check
assert_rc 0 "warning only: exit 0"
assert_contains "$T_OUT" 'no changelog.d' "product code without a fragment warns"
mkdir -p "$G/changelog.d"
echo '- x (#1).' >"$G/changelog.d/1.fixed.md"
git -C "$G" add -A && git -C "$G" commit -qm frag
check
assert_not_contains "$T_OUT" '::warning::' "a fragment silences it"
echo '- Upgrade (#2).' >"$G/changelog.d/2.upgrade.md"
git -C "$G" add -A && git -C "$G" commit -qm upgrade
check
assert_contains "$T_OUT" 'upgrading.d/2.upgrade.md' "an upgrade needs matching instructions"
mkdir -p "$G/upgrading.d"
echo '### Upgrade (#2)' >"$G/upgrading.d/2.upgrade.md"
git -C "$G" add -A && git -C "$G" commit -qm instructions
check
assert_not_contains "$T_OUT" '::warning::' "matching instructions satisfy the check"
echo '# Upgrading' >"$G/UPGRADING.md"
echo c >"$G/CHANGELOG.md" && git -C "$G" add -A && git -C "$G" commit -qm cl
check
assert_contains "$T_OUT" 'only on release/*' "direct CHANGELOG.md edit warns"
assert_contains "$T_OUT" 'UPGRADING.md is edited only' "direct upgrade history edits warn"
check release/v1.0.0
assert_not_contains "$T_OUT" '::warning::' "release branch may edit it"
BASIC_ROOT="$G" GITHUB_HEAD_REF=feature/1-x CHANGELOG_CHECK_STRICT=1 run "$CHECK" develop
assert_rc 1 "strict mode fails"
git -C "$G" checkout -q develop && git -C "$G" checkout -q -b feature/2-t
echo t >"$G/backend/tests/AtTest.php" && git -C "$G" add -A && git -C "$G" commit -qm tests
check feature/2-t
assert_not_contains "$T_OUT" '::warning::' "tests only need no fragment"
echo '- Revised summary (#8).' >"$G/changelog.d/8.upgrade.md"
git -C "$G" add -A && git -C "$G" commit -qm revise
check feature/2-t
assert_not_contains "$T_OUT" '::warning::' "instructions already on develop satisfy the check"
BASIC_ROOT="$G" run "$CHECK" main
assert_rc 0 "other base is skipped"

# --- build-out paths of the release (#1089) ----------------------------------------------------------------------
fresh
G=(git -c user.name=T -c user.email=t@example.invalid -C "$R")
printf '{"version":1,"buildOutPaths":["frontend/libs/project/**","README.md"],"additivePaths":[],"seededPaths":["README.md"]}\n' >"$R/.starter.json"
mkdir -p "$R/frontend/libs/project" "$R/backend"
printf 'a\n' >"$R/frontend/libs/project/site.ts"
"${G[@]}" init -q
"${G[@]}" add -A
"${G[@]}" commit -qm first
"${G[@]}" tag v1.0.0
BASIC_ROOT="$R" run "$ASSEMBLE" v1.1.0 --date 2026-02-02 --dry-run
assert_not_contains "$T_OUT" 'build-out paths' "no build-out path changed: no line"
printf 'b\n' >"$R/frontend/libs/project/site.ts"
printf 'core\n' >"$R/backend/core.php"
printf 'readme\n' >"$R/README.md"
"${G[@]}" add -A
"${G[@]}" commit -qm second
BASIC_ROOT="$R" run "$ASSEMBLE" v1.1.0 --date 2026-02-02 --dry-run
assert_contains "$T_OUT" 'This release changes build-out paths: `frontend/libs/project/site.ts`.' "the changed build-out path is listed"
assert_not_contains "$T_OUT" 'core.php' "starter paths are not listed"
assert_contains "$T_OUT" 'seeded build-out paths: `README.md`. bin/starter-update.sh updates a seeded file the build-out never modified, keeps a file the build-out changed' "a seeded path gets its own wording"
assert_not_contains "$T_OUT" 'build-out paths: `frontend/libs/project/site.ts`, `README.md`' "a seeded path is not listed as a conflict candidate"

finish
