#!/bin/bash
# Two independent lanes, starting at the same develop commit, in both merge orders.
. "$(dirname "$0")/lib.sh"
[ -d "$T_DIR" ] && [ -n "$T_DIR" ] || exit 1
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_ALLOW_PROTOCOL=file
export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.invalid GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.invalid
unset CI_SCOPE_BASE GITHUB_EVENT_PATH GITHUB_HEAD_REF GITHUB_REF_NAME CHANGELOG_CHECK_STRICT HANDBOOK_CHECK HANDBOOK_PR_BODY HANDBOOK_EVENT_PATH
lint() {
	CI_SCOPE_BASE=develop GITHUB_HEAD_REF="$1" "$T_ROOT/bin/check/docs-lint.sh"
}
run_tools() (
	cd "$BASIC_ROOT/frontend" || exit 1
	bash -c "$(node -p "require('./package.json').scripts['test:tools']")"
)

setup_lanes() (
	set -e
	git init -q -b develop "$T_DIR/base"
	cd "$T_DIR/base"
	mkdir -p docs/api/topics docs/extension-points frontend/tools bin/lib
	cp "$T_ROOT/frontend/package.json" frontend/
	cp "$T_ROOT/bin/lib/cpu-count.sh" bin/lib/
	echo 'throw Error("SSR must stay separate")' >frontend/tools/ssr-example.test.mjs
	printf '# API overview\n' >docs/api/topics/overview.md
	printf '# Extension overview\n' >docs/extension-points/overview.md
	printf '# Changelog\n\n## [Unreleased]\n' >CHANGELOG.md
	printf '# Upgrading\n\n## Previous release\n\nExisting steps.\n' >UPGRADING.md
	for dir in extension-points api/topics; do
		BASIC_ROOT="$PWD" "$T_ROOT/bin/chapter-index.sh" "$dir" >"docs/$dir/index.md" || exit 1
	done
	git add .
	git commit -qm base
	git clone -q . "$T_DIR/lanes"
	cd "$T_DIR/lanes"
	for id in 9 20; do
		git checkout -qb "feature/$id" develop
		mkdir -p upgrading.d changelog.d frontend/tools
		printf -- '- Change (#%s).\n' "$id" >"changelog.d/$id.upgrade.md"
		printf '### Upgrade %s\n\nFollow these steps.\n' "$id" >"upgrading.d/$id.upgrade.md"
		printf '# API %s\n' "$id" >"docs/api/topics/topic-$id.md"
		printf '# Point %s\n' "$id" >"docs/extension-points/point-$id.md"
		printf 'console.log("checked %s");\n' "$id" >"frontend/tools/check-$id.test.mjs"
		git add .
		git commit -qm "Lane $id"
	done
)
setup_lanes || exit 1
for order in '9 20' '20 9'; do
	export BASIC_ROOT="$T_DIR/order-${order%% *}"
	git clone -q -b develop "$T_DIR/lanes" "$BASIC_ROOT" || exit 1
	for id in $order; do
		run git -C "$BASIC_ROOT" merge --no-ff --no-edit "origin/feature/$id"
		assert_rc 0 "$order: merge $id into develop"
	done
	run cmp "$T_ROOT/frontend/package.json" "$BASIC_ROOT/frontend/package.json"
	assert_rc 0 "$order: package scripts unchanged"
	run run_tools
	assert_rc 0 "$order: tool tests run without SSR"
	for id in 9 20; do
		assert_contains "$T_OUT" "checked $id" "$order: discovered $id"
	done
	# No lint configuration here. The guard must run before tool selection.
	run lint feature/merged
	assert_rc 0 "$order: develop PR leaves both committed indexes untouched"
	for head in release/v2.0.0 hotfix/1-example main; do
		run lint "$head"
		assert_rc 1 "$order: stale indexes fail on $head"
		assert_contains "$T_ERR" 'Regenerate' "$order: release failure explains assembly"
	done
	# Snapshot the integrated lanes as the release base in a local CI remote.
	remote="$T_DIR/remote-${order%% *}"
	git clone -q --bare "$BASIC_ROOT" "$remote" || exit 1
	git -C "$BASIC_ROOT" remote set-url origin "$remote" || exit 1
	git -C "$BASIC_ROOT" checkout -qb release/v2.0.0 || exit 1
	assemble() { "$T_ROOT/bin/changelog-assemble.sh" v2.0.0 --date 2026-12-01 "$@"; }
	run assemble --dry-run
	assert_rc 0 "$order: preview"
	assert_contains "$T_OUT" '### Upgrade 9' "preview includes instructions"
	assert_eq '' "$(git -C "$BASIC_ROOT" status --porcelain)" "preview leaves the merge clean"
	run assemble
	assert_rc 0 "$order: release cut"
	history="$BASIC_ROOT/UPGRADING.md"
	assert_eq '## [2.0.0] - 2026-12-01' "$(sed -n '3p' "$history")" "dated release below title"
	assert_eq '9 20' "$(awk '/^### Upgrade /{print $3}' "$history" | paste -sd ' ' -)" "numeric order"
	assert_eq 'Existing steps.' "$(tail -n 1 "$history")" "old history follows"
	assert_eq 0 "$(count_files "$BASIC_ROOT/upgrading.d" '*.md')" "notes consumed"
	for id in 9 20; do
		assert_contains "$BASIC_ROOT/docs/api/topics/index.md" "[API $id](topic-$id.md)" "API index includes $id"
		assert_contains "$BASIC_ROOT/docs/extension-points/index.md" "[Point $id](point-$id.md)" "index includes $id"
	done
	run lint release/v2.0.0
	assert_rc 0 "$order: assembled indexes pass"
	git -C "$BASIC_ROOT" commit -qam "Release cut" || exit 1
	git -C "$remote" fetch -q "$BASIC_ROOT" release/v2.0.0:refs/heads/main || exit 1
	backmerge=chore/1-backmerge-v2.0.0
	git -C "$BASIC_ROOT" checkout -qb "$backmerge" develop || exit 1
	git -C "$BASIC_ROOT" merge -q --no-ff --no-edit release/v2.0.0 || exit 1
	HANDBOOK_CHECK=true GITHUB_HEAD_REF="$backmerge" run "$T_ROOT/bin/check/changelog-fragment.sh" develop
	assert_rc 0 "$order: fragment step accepts both released indexes on back-merge"
	assert_contains "$T_OUT" 'handbook: skipped back-merge because' "back-merge explains the exemption"
	run lint "$backmerge"
	assert_rc 0 "$order: back-merge matches origin/main"
	if [ "$order" = '9 20' ]; then dir=extension-points; else dir=api/topics; fi
	echo 'manual edit' >>"$BASIC_ROOT/docs/$dir/index.md"
	run lint main
	assert_rc 1 "$order: hand-edited $dir index fails on main"
	git -C "$BASIC_ROOT" commit -qm "Edit index" -- "docs/$dir/index.md" || exit 1
	HANDBOOK_CHECK=true GITHUB_HEAD_REF="$backmerge" run "$T_ROOT/bin/check/changelog-fragment.sh" develop
	assert_rc 1 "$order: hand edit on the back-merge fails"
	assert_contains "$T_ERR" "Leave docs/$dir/index.md unchanged" "back-merge rejects the edited index"
	run lint feature/edited
	assert_rc 1 "$order: develop PR cannot edit $dir index"
	assert_contains "$T_ERR" "Leave docs/$dir/index.md unchanged" "index failure names the edited file"
	GITHUB_HEAD_REF=feature/edited run "$T_ROOT/bin/check/changelog-fragment.sh" develop
	assert_rc 1 "$order: CI rejects index edits even in fragment warning mode"
	assert_contains "$T_ERR" "Leave docs/$dir/index.md unchanged" "CI uses the merge base"
done
# Simulate API and history failures without contacting Gitea.
export BASIC_ROOT="$T_DIR/outage"
mkdir -p "$BASIC_ROOT/bin/check" "$BASIC_ROOT/.gitea/scripts"
cp "$T_ROOT/bin/check/changelog-fragment.sh" "$BASIC_ROOT/bin/check/"
scripts="$BASIC_ROOT/.gitea/scripts"
cat >"$scripts/changed-files.sh" <<'SH'
#!/bin/sh
[ -n "$changed" ] || exit 1
printf '%s\0' "$changed"
if [ -n "$second" ]; then printf '%s\0' "$second"; fi
SH
chmod +x "$scripts/changed-files.sh"
printf '%s\n' '#!/bin/sh' 'echo first' 'echo second' >"$BASIC_ROOT/bin/git"
chmod +x "$BASIC_ROOT/bin/git"
for reason in 'base fetch failed' 'no unique merge base'; do
	if [ "$reason" = 'base fetch failed' ]; then
		echo 'exit 1' >"$scripts/fetch-base.sh"
	else
		echo 'exit 0' >"$scripts/fetch-base.sh"
	fi
	for path in '' docs/api/topics/index.md; do
		PATH="$BASIC_ROOT/bin:$PATH" changed="$path" run "$BASIC_ROOT/bin/check/changelog-fragment.sh" develop
		if [ "$reason" = 'base fetch failed' ]; then
			assert_contains "$T_ERR" "merge base not proven complete" "failed deepening explains why the local diff is unsafe"
		fi
		if [ -z "$path" ]; then
			assert_rc 0 "$reason: unavailable list does not block unrelated PRs"
			assert_contains "$T_OUT" "$reason, no known index changes, skipping" "skip explains why"
		else
			assert_rc 1 "$reason: known index change requires history"
			assert_contains "$T_OUT" "$reason, cannot verify" "failure explains why"
		fi
	done
done
# Exercise the real handbook CLI with the same NUL-delimited input as CI.
mkdir -p "$BASIC_ROOT"/{docs/handbook,frontend/tools,frontend/libs/core/i18n/src}
cp "$T_ROOT/frontend/tools/handbook-changes.mjs" "$BASIC_ROOT/frontend/tools/" || exit 1
cp "$T_ROOT/frontend/libs/core/i18n/src/locales.ts" "$BASIC_ROOT/frontend/libs/core/i18n/src/" || exit 1
chapter=docs/handbook/blog.md
other=docs/handbook/pages.md
touch "$BASIC_ROOT/$chapter" "$BASIC_ROOT/$other"
check="$BASIC_ROOT/bin/check/changelog-fragment.sh"
handbook() {
	HANDBOOK_CHECK=true GITHUB_HEAD_REF="$1" changed="$3" second="${4:-}" run "$check" "$2"
}
changed="$chapter" GITHUB_HEAD_REF=feature/docs run "$check" develop
assert_rc 0 "without HANDBOOK_CHECK an English change alone is allowed"
handbook feature/docs develop "$chapter"
assert_rc 1 "an English chapter needs translations"
assert_contains "$T_ERR" 'docs/handbook/de/blog.md' "missing translation is named"
handbook hotfix/1-docs main "$chapter"
assert_rc 1 "hotfixes to main need translations"
assert_contains "$T_ERR" 'docs/handbook/de/blog.md' "hotfix runs the chapter check"
handbook release/v2.0.0 main "$chapter"
assert_rc 0 "release does not replay earlier chapter checks"
assert_contains "$T_OUT" 'handbook: skipped release branch because' "release explains the exemption"
handbook feature/docs main "$chapter"
assert_rc 0 "only hotfixes to main run the handbook check"
body=$'Link fix\nHandbook-no-translation: '"$chapter"$'\nCloses #1'
HANDBOOK_PR_BODY="$body" handbook feature/docs develop "$chapter"
assert_rc 0 "a complete description line exempts its chapter"
HANDBOOK_PR_BODY="$body" handbook feature/docs develop "$chapter" "$other"
assert_rc 1 "the exemption does not cover another chapter"
assert_contains "$T_ERR" 'docs/handbook/de/pages.md' "second chapter still needs translations"
assert_not_contains "$T_ERR" 'docs/handbook/de/blog.md' "first chapter stays exempt"
# The review source can exceed the Linux limit for a single environment string (issue 2754).
assert_not_contains "$T_ROOT/.gitea/workflows/ci.yml" 'HANDBOOK_PR_BODY:' "the docs job never exports the whole description"
assert_contains "$T_ROOT/.gitea/workflows/ci.yml" 'HANDBOOK_EVENT_PATH="$GITHUB_EVENT_PATH" bin/check/changelog-fragment.sh' "the docs job passes the event path"
node -e 'console.log(JSON.stringify({pull_request: {body: "x".repeat(215000) + "\n" + process.argv[1]}}))' "$body" >"$T_DIR/event.json"
HANDBOOK_EVENT_PATH="$T_DIR/event.json" handbook feature/docs develop "$chapter"
assert_rc 0 "the event preserves an exemption after a large review excerpt"
HANDBOOK_EVENT_PATH="$T_DIR/event.json" handbook feature/docs develop "$chapter" "$other"
assert_rc 1 "the event exempts only the named chapter"
assert_contains "$T_ERR" 'docs/handbook/de/pages.md' "the other chapter is still reported"
assert_not_contains "$T_ERR" 'xxxxxxxxxx' "the review excerpt stays out of diagnostics"
echo 'private-event-canary' >"$T_DIR/event.json"
HANDBOOK_EVENT_PATH="$T_DIR/event.json" handbook feature/docs develop docs/guide.md
assert_rc 1 "an unreadable event fails even without chapter changes"
assert_not_contains "$T_ERR" 'private-event-canary' "a parse error never prints event data"
handbook feature/docs '' "$chapter"
assert_rc 1 "missing base fails even with a known list"
assert_contains "$T_ERR" 'missing pull request base' "missing base is explained"
echo 'exit 1' >"$scripts/fetch-base.sh"
handbook feature/docs develop ''
assert_rc 1 "unknown changed paths block a handbook check"
assert_contains "$T_ERR" 'cannot verify translation changes' "unknown paths are explained"
handbook feature/docs develop 'a file $(touch executed)' $'another\ndocs/handbook/blog.md'
assert_rc 0 "embedded newline cannot create a separate chapter path"
[ ! -e "$BASIC_ROOT/executed" ] && pass "file names stay data" || fail "file name executed as shell code"

echo 'touch fetched' >"$scripts/fetch-base.sh"
PATH="$BASIC_ROOT/bin:$PATH" changed=docs/guide.md GITHUB_HEAD_REF=feature/docs run "$BASIC_ROOT/bin/check/changelog-fragment.sh" develop
assert_rc 0 "ordinary docs changes use the API list"
[ ! -e "$BASIC_ROOT/fetched" ] && pass "ordinary docs changes skip the history fallback" || fail "ordinary docs changes fetched history"
if command -v markdownlint-cli2 >/dev/null && command -v lychee >/dev/null; then
	git clone -q -b develop "$T_DIR/lanes" "$T_DIR/links" || exit 1
	export BASIC_ROOT="$T_DIR/links"
	cp "$T_ROOT/.markdownlint-cli2.jsonc" "$BASIC_ROOT/"
	printf '# New chapter\\n\\nSee [missing](missing.md).\\n' >"$BASIC_ROOT/docs/api/topics/new.md"
	run lint feature/links
	assert_rc 1 "broken link in an unlisted chapter fails before release"
	assert_contains "$T_OUT" "missing.md" "link check reports the missing target"
	export BASIC_ROOT="$T_DIR/notes"
	mkdir -p "$BASIC_ROOT/upgrading.d"
	cp "$T_ROOT/.markdownlint-cli2.jsonc" "$BASIC_ROOT/"
	printf '# Instructions\n' >"$BASIC_ROOT/README.md"
	printf '### Upgrade\n\nSee [instructions](README.md).\n' >"$BASIC_ROOT/upgrading.d/9.upgrade.md"
	run "$T_ROOT/bin/check/docs-lint.sh"
	assert_rc 0 "upgrade links resolve from the root of the assembled history"
	printf '\nSee [missing](missing.md).\n' >>"$BASIC_ROOT/upgrading.d/9.upgrade.md"
	run "$T_ROOT/bin/check/docs-lint.sh"
	assert_rc 1 "broken upgrade link fails before release"
fi
# A newer index on the target branch is not a change made by the lane.
export BASIC_ROOT="$T_DIR/behind"
git clone -q -b develop "$T_DIR/lanes" "$BASIC_ROOT" || exit 1
git -C "$BASIC_ROOT" checkout -qb feature/behind origin/feature/9 || exit 1
git -C "$T_DIR/lanes" checkout -q develop || exit 1
echo 'Later release' >>"$T_DIR/lanes/docs/api/topics/index.md"
git -C "$T_DIR/lanes" commit -qam "Advance develop" || exit 1
git -C "$BASIC_ROOT" fetch -q origin develop || exit 1
run lint feature/behind
assert_rc 0 "develop changes after the merge base do not count as PR edits"
finish
