#!/bin/bash
# Real local repositories exercise the boundary and override review without network access.
. "$(dirname "$0")/lib.sh"
SCRIPT="$T_ROOT/bin/starter-check.sh"
export STARTER_UPSTREAM_URL=''

run jq -e '.version == 1 and .buildOutPaths == [
  "backend/src/Project/**", "backend/config/project/**", "backend/templates/project/**",
  "backend/migrations/*/project/**", "backend/tests/Project/**", "frontend/libs/project/**",
  "content/project/**", "fixtures/project/**", "design/tokens.json",
  "design/tokens.report.md", "design/tokens.email.json", "design/principles.md",
  "docs/project/**", "bin/project/**", "README.md", ".starter.lock", ".gitattributes"
] and .additivePaths == ["ai-log/**"]' "$T_ROOT/.starter.json"
assert_rc 0 "manifest contains exactly the ordered R-41-01 boundary"

# These Git mutations operate only on disposable fixtures, never the checkout.
fixture_git() {
	git -c user.name=Test -c user.email=test@example.invalid -c core.hooksPath=/dev/null \
		-c commit.gpgsign=false -c tag.gpgsign=false -C "$repo" "$@"
}
repo="$T_DIR/base"
mkdir -p "$repo/backend/src/Core" "$repo/bin/lib" "$repo/design"
git -c init.templateDir= init -q "$repo"
cp "$T_ROOT/.starter.json" "$repo/.starter.json"
printf 'baseline\n' >"$repo/backend/src/Core/Foo.php"
printf 'baseline\n' >"$repo/backend/src/Core/Delete.php"
printf 'baseline\n' >"$repo/backend/src/Core/Rename.php"
printf 'baseline\n' >"$repo/bin/lib/common.sh"
printf '# Baseline contrast report\n' >"$repo/design/tokens.report.md"
printf '{"primary":"#000000"}\n' >"$repo/design/tokens.email.json"
mkdir -p "$repo/.gitea/workflows"
printf "on:\n  schedule:\n    # nightly\n    - cron: '17 2 * * *'\njobs: {}\n" >"$repo/.gitea/workflows/ci.yml"
topics=frontend/libs/core/pages-default/starter-topics/content
mkdir -p "$repo/$topics" "$repo/fixtures/demo/starter"
printf 'title: Modules\n' >"$repo/$topics/en.yaml"
printf 'starter\n' >"$repo/fixtures/demo/starter/set.json"
printf '*.ignored\n' >"$repo/.gitignore"
fixture_git add .
fixture_git commit -qm 'Fixture starter'
fixture_git tag v0.5.0
run "$SCRIPT" --root "$repo"
assert_rc 0 "starter skips without a lock"
assert_eq 'starter-check: skipped (not a build-out: .starter.lock is missing)' "$(cat "$T_OUT")" "skip explains the missing lock"
# The default root is the script's own repository; a fixture keeps this independent of whether the
# checkout is the starter or a build-out (which carries a .starter.lock).
default_root="$T_DIR/default-root"
mkdir -p "$default_root/bin"
cp -R "$T_ROOT/bin/lib" "$default_root/bin/lib"
cp "$SCRIPT" "$default_root/bin/starter-check.sh"
run "$default_root/bin/starter-check.sh"
assert_rc 0 "default root is the script repository"
assert_contains "$T_OUT" 'skipped' "default root without a lock skips"

new_build_out() {
	repo="$T_DIR/$1"
	cp -R "$T_DIR/base" "$repo"
	printf '{"upstreamTag":"v0.5.0","overrides":[]}\n' >"$repo/.starter.lock"
}
new_build_out merge-driver
for driver in true false; do
	fixture_git config --local merge.ours.driver "$driver"
	run "$SCRIPT" --root "$repo"
	assert_rc 0 "$driver: merge driver warning does not fail the boundary check"
	assert_contains "$T_OUT" 'warning - repository merge.ours.driver is set' "$driver: persistent merge driver is reported"
	assert_contains "$T_OUT" 'git config --unset merge.ours.driver' "$driver: warning gives the removal command"
	assert_eq "$driver" "$(fixture_git config --local --get merge.ours.driver)" "$driver: check does not change the driver"
done
fixture_git config --local --unset merge.ours.driver
run "$SCRIPT" --root "$repo"
assert_rc 0 'no driver: boundary check passes'
assert_not_contains "$T_OUT" 'merge.ours.driver' 'no driver: no warning'

new_build_out clean
mkdir -p "$repo/frontend/libs/project/pages" "$repo/design" "$repo/content/project/legal" "$repo/ai-log"
printf 'project\n' >"$repo/frontend/libs/project/pages/x.ts"
printf '{}\n' >"$repo/design/tokens.json"
printf '# Generated contrast report\n' >"$repo/design/tokens.report.md"
printf '{"primary":"#005f8f"}\n' >"$repo/design/tokens.email.json"
printf 'Project\n' >"$repo/README.md"
printf '* text=auto\n' >"$repo/.gitattributes"
touch "$repo/content/project/legal/.gitkeep" "$repo/ai-log/new.md"
fixture_git add .
fixture_git commit -qm 'Initialize build-out'
run "$SCRIPT" --root "$repo"
assert_rc 0 "committed initialization and generated token outputs stay within build-out and additive paths"
assert_eq 'starter-check: OK (9 changed paths, all build-out paths)' "$(cat "$T_OUT")" "paths are counted once across both diffs"

new_build_out project-changelog
mkdir -p "$repo/docs/project" "$repo/changelog.d"
printf '%s\n' '- Project change (#1958).' >"$repo/docs/project/changelog.md"
run "$SCRIPT" --root "$repo"
assert_rc 0 "the project changelog is a build-out path"
printf '%s\n' '- Starter change (#1958).' >"$repo/changelog.d/1958.fixed.md"
run "$SCRIPT" --root "$repo"
assert_rc 1 "starter fragments stay protected in a build-out"
assert_contains "$T_OUT" 'changelog.d/1958.fixed.md' "the starter fragment violation is named"

# A project's own operations scripts have one place (#2285); everything else in bin/ stays the starter's, look-alikes included.
new_build_out operations
mkdir -p "$repo/bin/project/backup"
printf '#!/bin/bash\n' >"$repo/bin/project/backup/off-host.sh"
run "$SCRIPT" --root "$repo"
assert_rc 0 "bin/project/ belongs to the build-out"
for path in bin/deploy-acme.sh bin/project.sh bin/lib/project/x.sh; do
	mkdir -p "$repo/$(dirname "$path")"
	printf '#!/bin/bash\n' >"$repo/$path"
	run "$SCRIPT" --root "$repo"
	assert_rc 1 "$path stays a starter path"
	assert_contains "$T_OUT" "$path" "the violation $path is named"
	rm "$repo/$path"
done

# The minute of the nightly run is the project's own (#3037); nothing else in the pipeline is.
new_build_out nightly
pipeline="$repo/.gitea/workflows/ci.yml"
nightly() { sed "s/^    - cron: .*/    - cron: $1/" "$T_DIR/base/.gitea/workflows/ci.yml" >"$pipeline"; }
nightly "'5 3 \* \* \*'"
run "$SCRIPT" --root "$repo"
assert_rc 0 "another minute of the nightly run is the project's"
fixture_git add . && fixture_git commit -qm 'Own minute'
run "$SCRIPT" --root "$repo"
assert_rc 0 "also when it is committed"
for line in "'5 3 \* \* 1'" "'75 3 \* \* \*'" "'5 3 \* \* \*' # x" "'\* \* \* \* \*'"; do
	nightly "$line"
	run "$SCRIPT" --root "$repo"
	assert_rc 1 "refused as a time of the nightly run: $line"
done
nightly "'5 3 \* \* \*'"
printf 'env: {}\n' >>"$pipeline"
fixture_git add .
nightly "'5 3 \* \* \*'"
run "$SCRIPT" --root "$repo"
assert_rc 1 "a change beside it is found, also when only the index has it"
assert_contains "$T_OUT" '.gitea/workflows/ci.yml' "and names the pipeline"
# The mode belongs to the file: only the minute may differ, also when nothing else does. Each place has its own case.
mode_case() { # <description> <expected status>
	run "$SCRIPT" --root "$repo"
	assert_rc "$2" "$1"
	[ "$2" = 0 ] || assert_contains "$T_OUT" '.gitea/workflows/ci.yml' "$1: the pipeline is named"
}
fixture_git add . && fixture_git commit -qm 'Own minute again'
mode_case "the committed minute is fine before the mode changes" 0
chmod +x "$pipeline"
mode_case "an executable bit in the worktree alone is refused" 1
fixture_git update-index --chmod=+x .gitea/workflows/ci.yml
chmod -x "$pipeline"
mode_case "an executable bit in the index alone is refused" 1
chmod +x "$pipeline"
fixture_git add . && fixture_git commit -qm 'Executable'
fixture_git update-index --chmod=-x .gitea/workflows/ci.yml
chmod -x "$pipeline"
mode_case "an executable bit in HEAD alone is refused" 1
fixture_git commit -qm 'Mode of the starter'
mode_case "with the mode of the starter the minute is fine again" 0
# A file without a valid schedule must not pass as one whose minute was taken out for the comparison.
own=$(cat "$pipeline")
word=$(sed "s/^    - cron: .*/nightly/" "$pipeline")
printf '%s\n' "$word" >"$pipeline"
mode_case "the word nightly in place of the schedule is refused in the worktree alone" 1
fixture_git add .
printf '%s\n' "$own" >"$pipeline"
mode_case "the word nightly in place of the schedule is refused in the index alone" 1
fixture_git commit -qm 'No schedule'
fixture_git add .
mode_case "the word nightly in place of the schedule is refused in HEAD alone" 1
fixture_git commit -qm 'Schedule again'
mode_case "with the schedule everywhere the check is green" 0

# A merge by hand brings the presentation back that the project had removed (#3037): the next update would stop at it.
new_build_out returned
rm -r "${repo:?}/$topics" "$repo/fixtures/demo/starter"
fixture_git add -A && fixture_git commit -qm 'Initialize without the presentation'
run "$SCRIPT" --root "$repo"
assert_rc 0 "a removed presentation is fine"
fixture_git checkout -q -b release v0.5.0
printf 'title: More\n' >"$repo/$topics/more.yaml"
printf 'photo\n' >"$repo/fixtures/demo/starter/version.md"
fixture_git add -A && fixture_git commit -qm 'Release' && fixture_git tag v0.6.0
fixture_git checkout -q -
fixture_git merge -q --no-ff -m 'By hand' v0.6.0 >/dev/null 2>&1
jq -n --arg c "$(fixture_git rev-parse v0.6.0)" '{upstreamTag:"v0.6.0",upstreamCommit:$c,overrides:[]}' >"$repo/.starter.lock"
run "$SCRIPT" --root "$repo"
assert_rc 1 "files of the presentation that came back are refused at once"
assert_contains "$T_OUT" "$topics/more.yaml" "the article is named"
assert_contains "$T_OUT" 'fixtures/demo/starter/version.md' "the version post is named"
assert_contains "$T_OUT" 'git rm' "the way on is named"
fixture_git rm -q -r -f "$topics" fixtures/demo/starter
run "$SCRIPT" --root "$repo"
assert_rc 0 "without them the check is green"
# The way from a release without the folder (#3037): the project never had it, so it never removed it.
new_build_out older
fixture_git rm -q -r "$topics" fixtures/demo/starter
fixture_git reset -q -- .starter.lock
fixture_git commit -q --amend -m 'Release before the presentation' && fixture_git tag v0.4.0
fixture_git checkout -q -b release v0.4.0
fixture_git checkout -q v0.5.0 -- "$topics" fixtures/demo/starter
fixture_git commit -qm 'Release' && fixture_git tag v0.6.0
fixture_git checkout -q -
mkdir -p "$repo/fixtures/project/demo"
printf 'ours\n' >"$repo/fixtures/project/demo/set.json"
printf '{"upstreamTag":"v0.4.0","overrides":[]}\n' >"$repo/.starter.lock"
fixture_git add -A && fixture_git commit -qm 'Project'
run "$SCRIPT" --root "$repo"
assert_rc 0 "a project from before the presentation is fine"
fixture_git merge -q --no-ff -m 'By hand' v0.6.0 >/dev/null 2>&1
printf '{"upstreamTag":"v0.6.0","overrides":[]}\n' >"$repo/.starter.lock"
run "$SCRIPT" --root "$repo"
assert_rc 1 "version posts a project never had are refused after a merge by hand"
assert_contains "$T_OUT" 'fixtures/demo/starter/set.json' "the file is named"
assert_not_contains "$T_OUT" "$topics" "articles stay, as after bin/starter-update.sh: the project never removed them"
assert_not_contains "$T_OUT" 'fixtures/project' "files of the project are not named"
fixture_git rm -q -r -f fixtures/demo/starter
fixture_git add -A && fixture_git commit -q --amend --no-edit
run "$SCRIPT" --root "$repo"
assert_rc 0 "without the version posts the check is green"
assert_eq ours "$(cat "$repo/fixtures/project/demo/set.json")" "the set of the project is untouched"
new_build_out kept
rm "$repo/fixtures/demo/starter/set.json"
fixture_git add -A && fixture_git commit -qm 'Keep the articles'
run "$SCRIPT" --root "$repo"
assert_rc 0 "a project that kept the articles may keep them"

new_build_out sitename
mkdir -p "$repo/frontend/libs/project"
printf "export const SITE_NAME = 'basic';\n" >"$repo/frontend/libs/project/site.ts"
run "$SCRIPT" --root "$repo"
assert_rc 0 "a build-out that still shows SITE_NAME basic is only warned"
assert_contains "$T_OUT" "SITE_NAME" "the warning names SITE_NAME"
SITE_EXPORTS="SITE_NAME SITE_DEFAULT_THEME SITE_HEADER NAV_ITEMS SITE_LOCALES SITE_DEFAULT_LOCALE STARTER_PRESENTATION"
SHELL_EXPORTS="SITE_FOOTER SITE_THEME_OPTIONS"
# exports_file <names…> prints a file that exports each name (SITE_NAME with an own value)
exports_file() { for n in "$@"; do if [ "$n" = SITE_NAME ]; then echo "export const SITE_NAME = 'kind';"; else echo "export const $n = 1;"; fi; done; }
exports_file $SITE_EXPORTS >"$repo/frontend/libs/project/site.ts"
exports_file $SHELL_EXPORTS >"$repo/frontend/libs/project/shell.ts"
run "$SCRIPT" --root "$repo"
assert_not_contains "$T_OUT" "warning" "an own site name and every required export give no warning"
exports_file SITE_NAME SITE_HEADER >"$repo/frontend/libs/project/site.ts"
exports_file SITE_FOOTER >"$repo/frontend/libs/project/shell.ts"
run "$SCRIPT" --root "$repo"
assert_rc 0 "missing required exports of site.ts and shell.ts are only warned"
assert_contains "$T_OUT" "site.ts misses the required export(s) SITE_DEFAULT_THEME, NAV_ITEMS, SITE_LOCALES, SITE_DEFAULT_LOCALE, STARTER_PRESENTATION" "the warning names every missing site.ts export"
assert_contains "$T_OUT" "shell.ts misses the required export(s) SITE_THEME_OPTIONS" "the warning names the missing shell.ts export"
# the lists above equal the exports of the starter's own files, so a new starter export cannot go unchecked
for pair in "site:$SITE_EXPORTS" "shell:$SHELL_EXPORTS"; do
	actual=$(sed -n 's/^export [a-z]* \([A-Za-z_]*\).*/\1/p' "$T_ROOT/frontend/libs/project/${pair%%:*}.ts" | sort | tr '\n' ' ')
	expected=$(printf '%s\n' ${pair#*:} | sort | tr '\n' ' ')
	assert_eq "$expected" "$actual" "starter-check lists exactly the exports of the starter ${pair%%:*}.ts"
done

new_build_out core
printf 'changed\n' >>"$repo/backend/src/Core/Foo.php"
printf 'changed\n' >>"$repo/bin/lib/common.sh"
mkdir -p "$repo/frontend/libs/project/pages"
touch "$repo/frontend/libs/project/pages/x.ts"
before_head=$(fixture_git rev-parse HEAD)
before_status=$(fixture_git status --porcelain)
before_index=$(git hash-object "$repo/.git/index")
run "$SCRIPT" --root "$repo"
assert_rc 1 "AK-41-03: core changes fail"
assert_contains "$T_OUT" 'starter-check: FAILED - starter paths changed since v0.5.0:' "failure names the base tag"
assert_contains "$T_OUT" 'backend/src/Core/Foo.php' "core PHP path is reported"
assert_contains "$T_OUT" 'bin/lib/common.sh' "core script path is reported"
assert_not_contains "$T_OUT" 'frontend/libs/project/pages/x.ts' "build-out path is not a violation"
assert_not_contains "$T_OUT" '.starter.lock' "lock is not a violation"
assert_contains "$T_OUT" 'plan/40-starter/41-build-out.md R-41-02' "failure points to ownership rules"
assert_not_contains "$T_OUT" 'older bin/starter-update.sh' "a legacy lock gets no upstreamCommit hint"
assert_eq "$before_head" "$(fixture_git rev-parse HEAD)" "guard preserves HEAD"
assert_eq "$before_index" "$(git hash-object "$repo/.git/index")" "guard preserves the index bytes"
assert_eq "$before_status" "$(fixture_git status --porcelain)" "guard preserves working-tree state"

new_build_out widened-manifest
jq '.buildOutPaths += ["**"]' "$repo/.starter.json" >"$repo/widened.json"
mv "$repo/widened.json" "$repo/.starter.json"
printf 'changed\n' >>"$repo/backend/src/Core/Foo.php"
run "$SCRIPT" --root "$repo"
assert_rc 1 "a build-out cannot widen its own boundary"
assert_contains "$T_OUT" '.starter.json' "widened manifest is reported as a starter violation"
assert_contains "$T_OUT" 'backend/src/Core/Foo.php' "core change remains a violation despite the widened manifest"

new_build_out changes
fixture_git rm -q backend/src/Core/Delete.php
fixture_git mv backend/src/Core/Rename.php backend/src/Core/Renamed.php
printf 'untracked\n' >"$repo/untracked.txt"
printf 'unstaged\n' >>"$repo/bin/lib/common.sh"
printf 'staged\n' >>"$repo/backend/src/Core/Foo.php"
fixture_git add backend/src/Core/Foo.php
touch "$repo/skip.ignored"
run "$SCRIPT" --root "$repo"
assert_rc 1 "deletions, renames, staged, unstaged and untracked changes fail"
for path in backend/src/Core/Delete.php backend/src/Core/Rename.php backend/src/Core/Renamed.php \
	backend/src/Core/Foo.php bin/lib/common.sh untracked.txt; do
	assert_contains "$T_OUT" "$path" "reported: $path"
done
assert_not_contains "$T_OUT" 'skip.ignored' "ignored untracked files are excluded"
expected=$(printf '%s\n' backend/src/Core/Delete.php backend/src/Core/Foo.php backend/src/Core/Rename.php \
	backend/src/Core/Renamed.php bin/lib/common.sh untracked.txt)
assert_eq "$expected" "$(sed '1d;$d' "$T_OUT")" "violations are sorted and deduplicated"

new_build_out committed
printf 'committed\n' >"$repo/backend/src/Core/Foo.php"
fixture_git add .
fixture_git commit -qm 'Change core'
cp "$T_DIR/base/backend/src/Core/Foo.php" "$repo/backend/src/Core/Foo.php"
run "$SCRIPT" --root "$repo"
assert_rc 1 "HEAD changes remain visible even if the work tree reverses them"
assert_contains "$T_OUT" 'backend/src/Core/Foo.php' "committed core change is reported"

new_build_out staged-reversed
printf 'staged\n' >"$repo/backend/src/Core/Foo.php"
fixture_git add backend/src/Core/Foo.php
cp "$T_DIR/base/backend/src/Core/Foo.php" "$repo/backend/src/Core/Foo.php"
run "$SCRIPT" --root "$repo"
assert_rc 1 "staged changes remain visible even if the work tree reverses them"
assert_contains "$T_OUT" 'backend/src/Core/Foo.php' "staged core change is reported"

new_build_out migrations
mkdir -p "$repo/backend/migrations/Version1/project" "$repo/backend/migrations/Version1/core"
touch "$repo/backend/migrations/Version1/project/x.php"
run "$SCRIPT" --root "$repo"
assert_rc 0 "project migration is allowed"
touch "$repo/backend/migrations/Version1/core/x.php"
run "$SCRIPT" --root "$repo"
assert_rc 1 "core migration is rejected"
assert_contains "$T_OUT" 'backend/migrations/Version1/core/x.php' "core migration is listed"
assert_not_contains "$T_OUT" 'backend/migrations/Version1/project/x.php' "project migration is not listed"

new_build_out filenames
mkdir -p "$repo/docs/project/deep/nested"
odd='odd $(touch injected) `touch injected` [x] *.txt'
touch "$repo/$odd" "$repo/docs/project/deep/nested/$odd"
newline=$(printf 'line\nbreak')
touch "$repo/$newline"
run "$SCRIPT" --root "$repo"
assert_rc 1 "unusual names cannot hide starter violations"
assert_contains "$T_OUT" "$odd" "shell characters stay literal"
assert_contains "$T_OUT" "$newline" "newline-containing name stays intact"
assert_not_contains "$T_OUT" 'docs/project/' "nested build-out names are allowed"
[ ! -e "$repo/injected" ] && pass "filenames are never executed" || fail "filename was executed"

new_build_out missing-manifest
rm "$repo/.starter.json"
run "$SCRIPT" --root "$repo"
assert_rc 1 "deleting the working-tree manifest is a boundary violation"
assert_contains "$T_OUT" '.starter.json' "deleted manifest is reported"
new_build_out missing-base-manifest
fixture_git rm -q .starter.json
fixture_git commit -qm 'Fixture base without boundary manifest'
fixture_git tag v0.5.1
cp "$T_ROOT/.starter.json" "$repo/.starter.json"
printf '{"upstreamTag":"v0.5.1","overrides":[]}\n' >"$repo/.starter.lock"
run "$SCRIPT" --root "$repo"
assert_rc 2 "missing base manifest is a configuration error even with a working-tree manifest"
assert_contains "$T_ERR" '.starter.json is missing from base tag v0.5.1' "missing base manifest is explained"
new_build_out missing-tag
printf '{"upstreamTag":"v99.0.0","overrides":[]}\n' >"$repo/.starter.lock"
run "$SCRIPT" --root "$repo"
assert_rc 2 "missing local tag without a source is a configuration error"
assert_contains "$T_ERR" 'v99.0.0' "missing tag is named"
assert_contains "$T_ERR" 'upstream remote' "remote remedy is named"
assert_contains "$T_ERR" 'STARTER_UPSTREAM_URL' "URL remedy is named"
for lock in '{}' '{"upstreamTag":""}' '{"upstreamTag":42}' 'invalid'; do
	printf '%s\n' "$lock" >"$repo/.starter.lock"
	run "$SCRIPT" --root "$repo"
	assert_rc 2 "invalid or empty tag is rejected: $lock"
done
new_build_out invalid-manifest
printf '{"version":1,"buildOutPaths":null,"additivePaths":[]}\n' >"$repo/.starter.json"
run "$SCRIPT" --root "$repo"
assert_rc 1 "invalid working-tree manifest does not replace the base rules"
assert_contains "$T_OUT" '.starter.json' "invalid working-tree manifest is reported"
fixture_git add .starter.json
fixture_git commit -qm 'Fixture base with invalid boundary manifest'
fixture_git tag v0.5.1
cp "$T_ROOT/.starter.json" "$repo/.starter.json"
printf '{"upstreamTag":"v0.5.1","overrides":[]}\n' >"$repo/.starter.lock"
run "$SCRIPT" --root "$repo"
assert_rc 2 "invalid base manifest cannot silently allow paths"
assert_contains "$T_ERR" 'invalid boundary manifest .starter.json in base tag v0.5.1' "invalid base manifest is explained"
new_build_out presentation-path
jq '.presentationPaths += ["backend/src/**"]' "$T_ROOT/.starter.json" >"$repo/.starter.json"
fixture_git add .starter.json
fixture_git commit -qm 'Fixture base that calls the backend a presentation'
fixture_git tag v0.5.2
printf '{"upstreamTag":"v0.5.2","overrides":[]}\n' >"$repo/.starter.lock"
rm "$repo/backend/src/Core/Delete.php"
run "$SCRIPT" --root "$repo"
assert_rc 2 "a presentation path outside its folders cannot allow a deletion"
assert_contains "$T_ERR" "'backend/src/**'" "the entry is named"

# A filesystem remote covers both fallback mechanisms without using the network.
for source in remote url; do
	new_build_out "fetch-$source"
	fixture_git tag -d v0.5.0 >/dev/null
	if [ "$source" = remote ]; then
		fixture_git remote add upstream "$T_DIR/base"
		run "$SCRIPT" --root "$repo"
	else
		run env STARTER_UPSTREAM_URL="$T_DIR/base" "$SCRIPT" --root "$repo"
	fi
	assert_rc 0 "missing tag is fetched from local $source"
	run fixture_git rev-parse --verify 'refs/tags/v0.5.0^{commit}'
	assert_rc 0 "fallback installs the requested tag from $source"
done
# The recorded upstream commit makes the guard work without tags, a remote or a network (#1090).
base_sha=$(git -C "$T_DIR/base" rev-parse 'v0.5.0^{commit}')
lock_commit() { jq -n --arg c "$1" --arg t "${2:-v0.5.0}" '{upstreamTag:$t,upstreamCommit:$c,overrides:[]}' >"$repo/.starter.lock"; }
new_build_out offline
lock_commit "$base_sha"
fixture_git tag -d v0.5.0 >/dev/null
run "$SCRIPT" --root "$repo"
assert_rc 0 "the recorded commit replaces the tag: no tag, no remote, no network"
printf 'changed\n' >>"$repo/backend/src/Core/Foo.php"
run "$SCRIPT" --root "$repo"
assert_rc 1 "a core change is still found against the recorded commit"
assert_contains "$T_OUT" 'backend/src/Core/Foo.php' "the core path is reported"
assert_contains "$T_OUT" 'since v0.5.0' "the failure names the tag"
new_build_out missing-commit
lock_commit aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
run "$SCRIPT" --root "$repo"
assert_rc 2 "a recorded commit missing from the history is a configuration error"
assert_contains "$T_ERR" 'not in this repository' "the missing commit is explained"
assert_contains "$T_ERR" 'full clone' "the remedy is a full clone"
fixture_git add .
fixture_git commit -qm 'Initialize build-out'
git clone -q --depth 1 "file://$repo" "$T_DIR/shallow"
lock_commit "$base_sha"
cp "$repo/.starter.lock" "$T_DIR/shallow/.starter.lock"
run "$SCRIPT" --root "$T_DIR/shallow"
assert_rc 2 "a shallow clone without the recorded commit fails and never skips"
assert_contains "$T_ERR" 'shallow clone' "the shallow clone is named"
assert_contains "$T_ERR" 'full clone' "the remedy is a full clone"
new_build_out side-branch
fixture_git checkout -q -b side
printf 'side\n' >"$repo/side.txt"
fixture_git add side.txt
fixture_git commit -qm 'Side commit'
side_sha=$(fixture_git rev-parse HEAD)
fixture_git checkout -q -
lock_commit "$side_sha"
run "$SCRIPT" --root "$repo"
assert_rc 2 "a recorded commit outside the history of HEAD is rejected"
assert_contains "$T_ERR" 'not an ancestor of HEAD' "the missing ancestry is explained"
bad=0
for value in '"nothex"' '42' 'null' '""'; do
	bad=$((bad + 1))
	new_build_out "bad-commit-$bad"
	printf '{"upstreamTag":"v0.5.0","upstreamCommit":%s,"overrides":[]}\n' "$value" >"$repo/.starter.lock"
	run "$SCRIPT" --root "$repo"
	if [ "$value" = '""' ]; then assert_rc 0 "an empty upstreamCommit counts as absent: falls back to the tag"
	else assert_rc 2 "a malformed upstreamCommit is rejected: $value"; fi
done

# A lock from before upstreamCommit: the commit comes from the merge that adopted the tag (offline migration).
new_build_out migrate
fixture_git checkout -q -b starter-side v0.5.0
printf 'new core\n' >"$repo/backend/src/Core/Foo.php"
fixture_git commit -qam 'Starter release 0.7.0'
fixture_git tag v0.7.0
printf 'newer core\n' >"$repo/backend/src/Core/Foo.php"
fixture_git commit -qam 'Starter release 0.7.1'
fixture_git tag v0.7.1
fixture_git checkout -q -
printf 'Project\n' >"$repo/README.md"
fixture_git add .
fixture_git commit -qm 'Build-out work'
fixture_git merge -q --no-ff -m "chore(starter): adopt starter v0.7.0" v0.7.0
fixture_git tag -d v0.7.0 v0.5.0 >/dev/null
printf '{"upstreamTag":"v0.7.0","overrides":[]}\n' >"$repo/.starter.lock"
run "$SCRIPT" --root "$repo"
assert_rc 0 "without upstreamCommit the adopting update merge gives the base (no tag, no remote)"
fixture_git merge -q --no-ff -m "Merge tag 'v0.7.1'" v0.7.1
fixture_git tag -d v0.7.1 >/dev/null
printf '{"upstreamTag":"v0.7.1","overrides":[]}\n' >"$repo/.starter.lock"
run "$SCRIPT" --root "$repo"
assert_rc 0 "a manual 'Merge tag' commit gives the base too"
printf 'changed\n' >>"$repo/backend/src/Core/Foo.php"
run "$SCRIPT" --root "$repo"
assert_rc 1 "the migrated base still catches a core change"
new_build_out migrate-init
fixture_git add .
fixture_git commit -qm 'chore(starter): initialize shop from starter v0.5.0'
fixture_git tag -d v0.5.0 >/dev/null
run "$SCRIPT" --root "$repo"
assert_rc 0 "the initialization commit gives the base of a build-out that never updated"
# A build-out commit is never a base (it contains .starter.lock): neither by subject nor as upstreamCommit.
new_build_out build-out-base
fixture_git checkout -q -b update-branch
printf 'core edit\n' >>"$repo/backend/src/Core/Foo.php"
fixture_git add .
fixture_git commit -qm 'Build-out commit with a lock and a core edit'
build_out_sha=$(fixture_git rev-parse HEAD)
fixture_git checkout -q -
printf 'Project\n' >"$repo/README.md"
fixture_git add README.md
fixture_git commit -qm 'Build-out work'
fixture_git merge -q --no-ff -m "chore(starter): adopt starter v0.8.0" update-branch
fixture_git tag -d v0.5.0 >/dev/null
printf '{"upstreamTag":"v0.8.0","overrides":[]}\n' >"$repo/.starter.lock"
run "$SCRIPT" --root "$repo"
assert_rc 2 "a merge subject cannot turn a build-out commit into the base"
lock_commit "$build_out_sha" v0.8.0
run "$SCRIPT" --root "$repo"
assert_rc 2 "an upstreamCommit that is a build-out commit is rejected"
assert_contains "$T_ERR" 'build-out commit, not a starter commit' "the rejection is explained"
# Nothing to find: the error carries the one-line command; it works once the starter is reachable and then needs nothing.
new_build_out migrate-command
fixture_git tag -d v0.5.0 >/dev/null
run "$SCRIPT" --root "$repo"
assert_rc 2 "a legacy lock without tag and without a matching merge fails"
assert_contains "$T_ERR" 'has no upstreamCommit' "the missing field is named"
sed -n 's/.*record the adopted commit once with: //p' "$T_ERR" >"$T_DIR/record.sh"
assert_contains "$T_DIR/record.sh" "git fetch upstream tag v0.5.0" "the command fetches the tag"
fixture_git remote add upstream "$T_DIR/base"
run bash -c "cd '$repo' && . '$T_DIR/record.sh'"
assert_rc 0 "the printed command records the commit"
assert_eq "$base_sha" "$(jq -r .upstreamCommit "$repo/.starter.lock")" "the lock now has the upstream commit"
fixture_git remote remove upstream
fixture_git tag -d v0.5.0 >/dev/null
run "$SCRIPT" --root "$repo"
assert_rc 0 "after recording, the guard needs no tag and no remote"
for arg in --unknown --yes --root; do
	run "$SCRIPT" "$arg"
	assert_rc 1 "usage rejects $arg"
	assert_contains "$T_ERR" 'Usage:' "usage is printed for $arg"
done

# Override reports compare tagged Core bytes, never local edits or boundary violations.
new_build_out override-base
leaf=contact-confirmation.en.html.twig
core=backend/templates/core/mail/x.twig
project=backend/templates/project/mail/x.twig
mkdir -p "$repo/${core%/*}"
printf 'Old template\n' >"$repo/$core"
printf 'First wording\n' >"$repo/${core%/*}/$leaf"
fixture_git add .
fixture_git commit -qm 'Fixture old template'
fixture_git tag v0.6.0
printf 'New template\n' >"$repo/$core"
mkdir -p "$repo/${core%/*}/contact"
fixture_git mv "${core%/*}/$leaf" "${core%/*}/contact/$leaf"
printf 'New wording\n' >"$repo/${core%/*}/contact/$leaf"
fixture_git commit -qam 'Fixture changed template'
fixture_git tag v0.6.1
fixture_git rm -q "$core"
printf 'Later wording\n' >"$repo/${core%/*}/contact/$leaf"
fixture_git commit -qam 'Fixture removed template'
fixture_git tag v0.6.2
override_lock() {
	jq -n --arg core "$core" --arg project "$project" --arg checked "$1" --arg upstream "$2" \
		'{upstreamTag:$upstream, initialHead:"keep", extra:{a:1}, overrides:[{project:$project, core:$core, checkedAt:$checked}]}' >"$repo/.starter.lock"
}
override_report() { "$SCRIPT" --root "$repo" --overrides "$@" </dev/null; }
(
	core=${core%/*}/$leaf
	project=${project%/*}/$leaf
	override_lock v0.6.0 v0.6.1
)
run override_report --yes
assert_rc 0 'legacy override follows a mail leaf into its context'
assert_contains "$T_OUT" '-First wording' 'move report compares old bytes'
assert_contains "$T_OUT" '+New wording' 'move report compares new bytes'
jq '.upstreamTag="v0.6.2"' "$repo/.starter.lock" >"$T_DIR/later-lock"
cp "$T_DIR/later-lock" "$repo/.starter.lock"
run override_report
assert_contains "$T_OUT" '+Later wording' 'flat mapping still works after checkedAt advances'
override_lock v0.6.0 v0.6.1
before=$(cat "$repo/.starter.lock")
run override_report
assert_rc 0 'changed override is a notice, not boundary failure'
assert_contains "$T_OUT" "$project: CHANGED" 'changed override reported'
assert_contains "$T_OUT" '-Old template' 'diff shows old bytes'
assert_contains "$T_OUT" '+New template' 'diff shows new bytes'
assert_contains "$T_OUT" 'no terminal' 'noninteractive review explains no advance'
assert_eq "$before" "$(cat "$repo/.starter.lock")" 'noninteractive changed lock stays byte-identical'
# Use a local pseudo-terminal to exercise the real y/N prompt, with a timeout.
interactive_report() {
	python3 -c '
import os, pty, subprocess, sys
master, slave = pty.openpty()
try:
    os.write(master, (sys.argv[3] + "\n").encode())
    result = subprocess.run([sys.argv[1], "--root", sys.argv[2], "--overrides"],
                            stdin=slave, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=10)
    sys.stdout.buffer.write(result.stdout)
    sys.stderr.buffer.write(result.stderr)
    sys.exit(result.returncode)
finally:
    os.close(master)
    os.close(slave)
' "$SCRIPT" "$repo" "$1"
}
run interactive_report n
assert_rc 0 'terminal review can be declined'
assert_contains "$T_OUT" '[y/N]' 'terminal receives review prompt'
assert_eq "$before" "$(cat "$repo/.starter.lock")" 'declined review preserves lock'
run interactive_report y
assert_rc 0 'terminal review can be confirmed'
assert_eq v0.6.1 "$(jq -r '.overrides[0].checkedAt' "$repo/.starter.lock")" 'terminal confirmation advances checkedAt'
override_lock v0.6.0 v0.6.1
run override_report --yes
assert_rc 0 'yes confirms changed override'
assert_eq v0.6.1 "$(jq -r '.overrides[0].checkedAt' "$repo/.starter.lock")" 'yes advances checkedAt'
run jq -e '.initialHead=="keep" and .extra=={a:1}' "$repo/.starter.lock"
assert_rc 0 'review preserves unrelated lock keys'
run override_report
assert_rc 0 'equal tags succeed'
assert_contains "$T_OUT" 'unchanged' 'equal tags report unchanged'
assert_not_contains "$T_OUT" 'no terminal' 'unchanged entries need no review'
override_lock v0.6.1 v0.6.2
run override_report
assert_rc 0 'core removal is a notice'
assert_contains "$T_OUT" 'core file removed' 'removal reported'
assert_eq v0.6.1 "$(jq -r '.overrides[0].checkedAt' "$repo/.starter.lock")" 'removal needs review'
run override_report --yes
assert_rc 0 'removal can be confirmed'
assert_eq v0.6.2 "$(jq -r '.overrides[0].checkedAt' "$repo/.starter.lock")" 'confirmed removal advances'
run override_report
assert_rc 0 'equal tags with an already removed file succeed'
assert_contains "$T_OUT" 'unchanged' 'equal tags are unchanged even after removal'
override_lock v0.5.0 v0.6.0
run override_report
assert_rc 0 'core addition is a notice'
assert_contains "$T_OUT" 'core file added since checkedAt' 'addition reported'
override_lock v0.6.0 v0.6.0
# A new tag with identical bytes still advances unchanged overrides without a terminal.
fixture_git tag v0.6.3 v0.6.0
override_lock v0.6.0 v0.6.3
run override_report
assert_rc 0 'unchanged bytes across tags succeed'
assert_contains "$T_OUT" 'unchanged' 'unchanged bytes reported'
assert_eq v0.6.3 "$(jq -r '.overrides[0].checkedAt' "$repo/.starter.lock")" 'unchanged entry advances silently'
printf 'Unrelated change\n' >"$repo/README.md"
fixture_git add README.md
fixture_git commit -qm 'Fixture later tag after removal'
fixture_git tag v0.6.4
override_lock v0.6.2 v0.6.4
run override_report
assert_rc 0 'file absent at both tags has no change to review'
assert_contains "$T_OUT" 'unchanged' 'previously reviewed removal stays unchanged'
assert_eq v0.6.4 "$(jq -r '.overrides[0].checkedAt' "$repo/.starter.lock")" 'already reviewed removal advances silently'
for entry in '{}' 'null' '42' \
	'{"project":"docs/project/x","core":"x/core/y","checkedAt":42}' \
	'{"project":"docs/project/x","core":"x/core/y","checkedAt":""}' \
	'{"project":"/docs/project/x","core":"x/core/y","checkedAt":"v0.6.0"}' \
	'{"project":"docs/project/../x","core":"x/core/y","checkedAt":"v0.6.0"}' \
	'{"project":"docs/project/x","core":"/x/core/y","checkedAt":"v0.6.0"}' \
	'{"project":"docs/project/x","core":"x/core/../y","checkedAt":"v0.6.0"}' \
	'{"project":"docs/project/x","core":"x//core/y","checkedAt":"v0.6.0"}' \
	'{"project":"docs/project/x","core":"x/core/y\u0000z","checkedAt":"v0.6.0"}' \
	'{"project":"docs/project/x","core":"x/not-core/y","checkedAt":"v0.6.0"}' \
	'{"project":"bin/x","core":"x/core/y","checkedAt":"v0.6.0"}' \
	'{"project":"docs/project/x","core":"x/core/y","checkedAt":"--bad"}' \
	'{"project":"docs/project/x","core":"x/core/y","checkedAt":"v99.0.0"}'; do
	printf '{"upstreamTag":"v0.6.1","overrides":[%s]}\n' "$entry" >"$repo/.starter.lock"
	before=$(cat "$repo/.starter.lock")
	run override_report --yes
	assert_rc 2 "malformed entry or unresolvable tag rejected: $entry"
	assert_eq "$before" "$(cat "$repo/.starter.lock")" 'invalid review preserves lock'
done
override_lock v0.6.0 v0.6.1
jq '.overrides += [{project:"docs/project/x",core:"bad",checkedAt:"v0.6.0"}]' "$repo/.starter.lock" >"$T_DIR/lock"
cp "$T_DIR/lock" "$repo/.starter.lock"
before=$(cat "$repo/.starter.lock")
run override_report --yes
assert_rc 2 'invalid later entry rejects the report'
assert_eq "$before" "$(cat "$repo/.starter.lock")" 'invalid later entry prevents partial advancement'
# Both tag fallbacks are shared with boundary mode and work offline.
for source in remote url; do
	new_build_out "override-fetch-$source"
	core=backend/src/core/x
	project=docs/project/x
	override_lock v0.5.0 v0.5.0
	fixture_git tag -d v0.5.0 >/dev/null
	if [ "$source" = remote ]; then
		fixture_git remote add upstream "$T_DIR/base"
		run override_report --yes
	else
		run env STARTER_UPSTREAM_URL="$T_DIR/base" "$SCRIPT" --root "$repo" --overrides --yes
	fi
	assert_rc 0 "override mode resolves missing tag through local $source"
done

# build-out-simulation is starter-only (#1122): it runs without .starter.lock and skips with a reason when the tree has one.
guard="$T_DIR/sim-guard"
mkdir -p "$guard/bin/tests" "$guard/bin/lib"
cp "$T_ROOT/bin/tests/build-out-simulation.test.sh" "$T_ROOT/bin/tests/lib.sh" "$guard/bin/tests/"
cp "$T_ROOT/bin/lib/build-out-tree.sh" "$T_ROOT/bin/lib/common.sh" "$guard/bin/lib/"
cp "$T_ROOT/bin/build-out-conformance.sh" "$guard/bin/"
run env -u BUILD_OUT_SIMULATION_NESTED BUILD_OUT_SIMULATION_GUARD_ONLY=1 bash "$guard/bin/tests/build-out-simulation.test.sh"
assert_rc 0 "build-out-simulation guard passes in a tree without .starter.lock"
assert_not_contains "$T_OUT" "SKIP" "the starter itself does not skip build-out-simulation"
printf '{}\n' >"$guard/.starter.lock"
run env -u BUILD_OUT_SIMULATION_NESTED BUILD_OUT_SIMULATION_GUARD_ONLY=1 bash "$guard/bin/tests/build-out-simulation.test.sh"
assert_rc 0 "build-out-simulation guard exits cleanly in a build-out"
assert_contains "$T_OUT" "SKIP build-out-simulation: starter-only suite" "a build-out skips build-out-simulation with a reason"

# bin/build-out-conformance.sh is starter-only as well (#1146): without .starter.lock it goes on (guard-only mode stops before any
# work), with one it skips with a reason, and the starter's own checkout never has the lock, so its CI never takes the skip path.
rm "$guard/.starter.lock"
run env -u BASIC_ROOT BUILD_OUT_CONFORMANCE_GUARD_ONLY=1 bash "$guard/bin/build-out-conformance.sh"
assert_rc 0 "build-out-conformance guard passes in a tree without .starter.lock"
assert_not_contains "$T_OUT" "SKIP" "the starter itself does not skip build-out-conformance"
printf '{}\n' >"$guard/.starter.lock"
run env -u BASIC_ROOT BUILD_OUT_CONFORMANCE_GUARD_ONLY=1 bash "$guard/bin/build-out-conformance.sh"
assert_rc 0 "build-out-conformance exits cleanly in a build-out"
assert_contains "$T_OUT" "SKIP build-out-conformance: starter-only" "a build-out skips build-out-conformance with a reason"
# (the starter does not track .starter.lock: no assertion here, it would never run in a build-out, which has the lock by design, #1175)
assert_contains "$T_ROOT/.gitea/workflows/ci.yml" "steps.kind.outputs.starter != 'false'" "the conformance job skips its steps only on an explicit build-out result (fails closed)"

finish
