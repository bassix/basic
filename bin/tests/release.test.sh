#!/bin/bash
# Test for bin/release.sh (AK-10-09, R-10-21) against the curl stub and a temp Git setup: bare repository as origin,
# one clone as BASIC_ROOT (stale, so the SHA must come from origin/main) and a second clone that creates the commits
# on main. Git identity only locally in the temp clones.
# Order of cases: inputs, API error, open issues, CHANGELOG, test definition, local main, dry run, the tag, reruns.
set -u
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"

export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
RELEASE="$T_ROOT/bin/release.sh"
ORIGIN="$T_DIR/origin.git"
CLONE="$T_DIR/clone"
PUSHER="$T_DIR/pusher"
TOKEN=test-token-123
export BASIC_ROOT="$CLONE" GITEA_URL=https://gitea.test GITEA_OWNER=owner GITEA_REPO=repo GITEA_TOKEN="$TOKEN"

# --- Git setup --------------------------------------------------------------------------------------------------
init_clone() { # $1: directory
	git clone -q "$ORIGIN" "$1" 2>/dev/null
	git -C "$1" symbolic-ref HEAD refs/heads/main
	git -C "$1" config user.name "Test Human"
	git -C "$1" config user.email "test@example.invalid"
	git -C "$1" config commit.gpgsign false
	git -C "$1" config tag.gpgsign false
	git -C "$1" config core.hooksPath "$T_DIR/no-hooks"
}

main_commit() { # $1: message; commits all changes from PUSHER to origin/main
	git -C "$PUSHER" add -A
	git -C "$PUSHER" commit -q --allow-empty -m "$1"
	git -C "$PUSHER" push -q origin main 2>/dev/null
}

origin_main() { git -C "$ORIGIN" rev-parse refs/heads/main; }
origin_tags() { git -C "$ORIGIN" tag --list "$1"; }
assert_no_tag() { # $1: description
	assert_eq "" "$(origin_tags '*')" "$1: no tag on the remote"
	assert_eq "" "$(git -C "$CLONE" tag --list)" "$1: no tag in the clone"
}

git init -q --bare "$ORIGIN"
git -C "$ORIGIN" symbolic-ref HEAD refs/heads/main
init_clone "$PUSHER"
printf 'basic\n' >"$PUSHER/README.md"
main_commit "chore: start"
init_clone "$CLONE"

# --- Stub helpers --------------------------------------------------------------------------------------------------
issue() { # number title [label,label…] [state, default open]
	jq -n -c --argjson n "$1" --arg t "$2" --arg l "${3:-}" --arg s "${4:-open}" \
		'{number: $n, title: $t, state: $s, labels: [$l | splits(",") | select(length > 0) | {name: .}]}'
}
as_array() { jq -s -c .; }

stub_milestone() { # <issues-json-array>
	stub_api_init
	rm -f "$STUB_API_DIR"/.count-*
	stub_route GET 'issues\?state=all&type=issues&milestones=v0\.1\.0&limit=50' 200 "$1"
}

RELEASE_ISSUE=$(issue 5 'Release v0.1.0')
ONLY_RELEASE=$(printf '%s\n' "$RELEASE_ISSUE" | as_array)

# The dated section that satisfies check (c); every case before it breaks one check at a time.
printf '# Changes\n\n## [Unreleased]\n\n## [0.1.0] - 2026-10-27\n\n- Start\n' >"$T_DIR/CHANGELOG.good"

# ==================================================================================================================
echo "# Inputs"
stub_milestone "$ONLY_RELEASE"
run "$RELEASE" v1.2
assert_rc 1 "invalid version v1.2"
assert_contains "$T_ERR" "invalid" "message for invalid version"
run "$RELEASE" 'v0.1.0;ls'
assert_rc 1 "version with special characters"
run "$RELEASE" v0.1.0-rc.1
assert_rc 1 "candidate tags are not a release"
run "$RELEASE" -v0.1.0
assert_rc 1 "version with leading minus is rejected as an option"
assert_contains "$T_ERR" "unknown option" "message for unknown option"
run "$RELEASE" --final v0.1.0
assert_rc 1 "the retired option --final is unknown"
assert_contains "$T_ERR" "unknown option" "message for --final"
run "$RELEASE"
assert_rc 1 "without version"
assert_contains "$T_ERR" "Version missing" "message for missing version"
run "$RELEASE" v0.1.0 v0.1.1
assert_rc 1 "two versions"
assert_no_tag "after input errors"
assert_eq "0" "$(requests_matching '.')" "no API call after input errors"

stub_api_init
stub_route GET 'issues\?state=all' 500 '{"message":"broken"}'
run "$RELEASE" v0.1.0
assert_rc 1 "API error while reading the issues aborts"
assert_contains "$T_ERR" "not readable" "message for the API error"
assert_no_tag "after API error"

stub_api_init
stub_route GET 'issues\?state=all' 200 '{"message":"not a list"}'
run "$RELEASE" v0.1.0
assert_rc 1 "unexpected API response aborts"
assert_contains "$T_ERR" "unexpected response" "message for the unexpected response"

# ==================================================================================================================
echo "# (b) Open issues of the milestone"
OPEN_ISSUES=$({
	printf '%s\n' "$RELEASE_ISSUE"
	issue 6 'Web design decision' 'type:decision'
	issue 7 'Build login' 'type:feature'
	issue 8 'Lesson from step 9' 'type:lesson'
	issue 9 'Mail sending' ''
} | as_array)
stub_milestone "$OPEN_ISSUES"
run "$RELEASE" v0.1.0
assert_rc 1 "open issues abort"
assert_contains "$T_ERR" "has open issues" "message for open issues"
assert_contains "$T_ERR" '#7 "Build login"' "open issue #7 named with title"
assert_contains "$T_ERR" '#9 "Mail sending"' "open issue #9 without label named"
assert_not_contains "$T_ERR" '  #5 "' "release issue not listed as open issue"
assert_contains "$T_ERR" '#6 "Web design decision"' "open issue with type:decision blocks"
assert_contains "$T_ERR" '#8 "Lesson from step 9"' "open issue with type:lesson blocks"
assert_no_tag "with open issues"
assert_eq "0" "$(requests_matching '^(POST|PUT|PATCH|DELETE) ')" "read-only API calls only"

# The release issue: a similar title blocks, two open release issues are ambiguous, none at all is refused.
stub_milestone "$({
	printf '%s\n' "$RELEASE_ISSUE"
	issue 12 'Release v0.1.0: security problem' 'type:decision'
} | as_array)"
run "$RELEASE" v0.1.0
assert_rc 1 "issue titled \"Release v0.1.0: …\" blocks"
assert_contains "$T_ERR" '#12 "Release v0.1.0: security problem"' "similar title named as open issue"
stub_milestone "$({
	printf '%s\n' "$RELEASE_ISSUE"
	issue 13 'Release v0.1.0 second attempt' ''
} | as_array)"
run "$RELEASE" v0.1.0
assert_rc 1 "two release issues abort"
assert_contains "$T_ERR" "release issue ambiguous" "clear message for two release issues"
stub_milestone '[]'
run "$RELEASE" v0.1.0
assert_rc 1 "milestone without a release issue aborts"
assert_contains "$T_ERR" "release issue missing" "clear message without a release issue"
stub_milestone "$(issue 7 'Build login' '' closed | as_array)"
run "$RELEASE" v0.1.0
assert_rc 1 "a milestone with closed implementation issues but no release issue aborts"
assert_contains "$T_ERR" "release issue missing" "closed implementation issues are no release issue"
stub_milestone "$(issue 7 'Build login' | as_array)"
run "$RELEASE" v0.1.0
assert_rc 1 "only an implementation issue aborts"
assert_contains "$T_ERR" "release issue missing" "release issue reported as missing"
assert_contains "$T_ERR" "milestone v0.1.0" "message names the milestone"

# More than 50 open issues: the implementation issue on page 2 must not be overlooked.
PAGE_1=$(jq -n -c '[range(100; 150) | {number: ., title: "Decision \(.)", state: "open", labels: [{name: "type:decision"}]}]')
PAGE_1=$(printf '%s\n%s\n' "$PAGE_1" "$RELEASE_ISSUE" | jq -s -c '.[0][0:49] + [.[1]]')
stub_api_init
stub_route_seq GET 'issues\?state=all&type=issues&milestones=v0\.1\.0&limit=50' 200 "$PAGE_1" "$(issue 7 'Build login' | as_array)"
run "$RELEASE" v0.1.0
assert_rc 1 "open issue on page 2 aborts"
assert_contains "$T_ERR" '#7 "Build login"' "issue from page 2 named"
assert_no_tag "with open issue on page 2"

# ==================================================================================================================
echo "# (c) CHANGELOG section"
stub_milestone "$ONLY_RELEASE"
run "$RELEASE" v0.1.0
assert_rc 1 "without CHANGELOG.md on origin/main"
assert_contains "$T_ERR" "CHANGELOG.md missing" "message for missing CHANGELOG.md"
assert_no_tag "without CHANGELOG.md"

# Wrong headings: different level, different version, prefix match, other forms, indented, not at line start.
cat >"$PUSHER/CHANGELOG.md" <<'EOF'
# Changes

## [Unreleased]

### [0.1.0] - 2026-10-27
## [0.1.01] - 2026-10-27
## [1.0.0] - 2026-10-27
## [0.1.0x] - 2026-10-27
## 0.1.0 - 2026-10-27
## v0.1.0 - 2026-10-27
## [v0.1.0] - 2026-10-27
 ## [0.1.0] - 2026-10-27
See ## [0.1.0] - 2026-10-27
EOF
main_commit "docs: CHANGELOG without section"
run "$RELEASE" v0.1.0
assert_rc 1 "CHANGELOG.md without matching section aborts"
assert_contains "$T_ERR" "no section for 0.1.0" "message for missing CHANGELOG section"
assert_no_tag "without CHANGELOG section"

for heading in '## [0.1.0] - Unreleased' '## [0.1.0]' '## [0.1.0] - 2026-10-27 (draft)' '## [0.1.0] - 2026-10-27 and more' \
	'## [0.1.0] - 2026-13-27' '## [0.1.0] - 26-10-27' '## [0.1.0] -2026-10-27'; do
	printf '# Changes\n\n%s\n\n- Start\n' "$heading" >"$PUSHER/CHANGELOG.md"
	main_commit "docs: CHANGELOG with heading $heading"
	run "$RELEASE" v0.1.0
	assert_rc 1 "heading '$heading' is not a dated section"
	assert_contains "$T_ERR" "is not dated" "message for the undated heading '$heading'"
done
assert_no_tag "with undated sections"

# ==================================================================================================================
echo "# (d) Test definition"
cp "$T_DIR/CHANGELOG.good" "$PUSHER/CHANGELOG.md"
main_commit "docs: dated CHANGELOG section"
run "$RELEASE" v0.1.0
assert_rc 1 "without test definition docs/qa/v0.1.0.md aborts"
assert_contains "$T_ERR" "test definition docs/qa/v0.1.0.md missing" "message for missing test definition"
assert_no_tag "without test definition"
assert_contains "$T_ERR" "ok (c)" "the dated CHANGELOG section is accepted"
assert_contains "$T_ERR" "ok (b)" "the other checks are reported as well"

mkdir -p "$PUSHER/docs/qa"
printf '# Test definition v0.1.0\n' >"$PUSHER/docs/qa/v0.1.0.md"
main_commit "docs: test definition"

echo "# (g) Release table updated by the release itself (minor releases)"
run "$RELEASE" v0.1.0
assert_rc 1 "without plan/README.md aborts"
assert_contains "$T_ERR" "plan/README.md missing" "message for the missing release table"
mkdir -p "$PUSHER/plan"
printf '| v0.1.0 | First | m | active |\n| v0.2.0 | Next | m | planned |\n' >"$PUSHER/plan/README.md"
main_commit "docs: table still active"
run "$RELEASE" v0.1.0
assert_rc 1 "the release still marked active aborts"
assert_contains "$T_ERR" "does not mark v0.1.0 as released" "message for the table not updated"
printf '| v0.2.0 | Next | m | active |\n' >"$PUSHER/plan/README.md"
main_commit "docs: table without a row for the release"
run "$RELEASE" v0.1.0
assert_rc 1 "a table without a row for the version aborts"
assert_contains "$T_ERR" "no release table row for v0.1.0" "message for the missing row"
printf '| v0.1.0 | First | m | released |\n| v0.2.0 | Next | m | active |\n| v0.3.0 | Later | m | active |\n' >"$PUSHER/plan/README.md"
main_commit "docs: two active"
run "$RELEASE" v0.1.0
assert_rc 1 "two other active releases abort"
assert_contains "$T_ERR" "2 other releases as active" "message for two active rows"
printf '| v0.1.0 | First | m | released |\n| v0.2.0 | Next | m | active |\n' >"$PUSHER/plan/README.md"
main_commit "docs: table updated by the release"
MAIN_1=$(origin_main)

# ==================================================================================================================
echo "# (a) Local main equals origin/main"
[ "$(git -C "$CLONE" rev-parse main)" != "$MAIN_1" ] && pass "precondition: local main in the clone is stale"
run "$RELEASE" v0.1.0
assert_rc 1 "stale local main aborts"
assert_contains "$T_ERR" "local main" "message names the local main"
assert_contains "$T_ERR" "differs from origin/main" "message for the stale local main"
assert_no_tag "with stale local main"
# All checks are reported, not only the first failure
stub_milestone "$(issue 7 'Build login' | as_array)"
run "$RELEASE" v0.1.0
assert_rc 1 "several failed checks abort"
assert_contains "$T_ERR" "differs from origin/main" "several failures: stale main reported"
assert_contains "$T_ERR" "release issue missing" "several failures: milestone reported"
stub_milestone "$ONLY_RELEASE"

git -C "$CLONE" pull -q --ff-only origin main 2>/dev/null
git -C "$CLONE" commit -q --allow-empty -m "feat: local commit that is not on origin"
run "$RELEASE" v0.1.0
assert_rc 1 "local main ahead of origin/main aborts"
assert_contains "$T_ERR" "differs from origin/main" "message for the local main that is ahead"
assert_no_tag "with local main ahead"
git -C "$CLONE" reset -q --hard origin/main

git -C "$CLONE" branch -q -m main moved
run "$RELEASE" v0.1.0
assert_rc 1 "without a local branch main"
assert_contains "$T_ERR" "no local branch main" "message for the missing local branch"
git -C "$CLONE" branch -q -m moved main

# ==================================================================================================================
echo "# Release issue closed (patch releases of the same milestone)"
CLOSED_RELEASE=$(issue 5 'Release v0.1.0' '' closed)
stub_milestone "$(printf '%s\n' "$CLOSED_RELEASE" | as_array)"
run "$RELEASE" --dry-run v0.1.0
assert_rc 0 "a closed release issue does not block when nothing else is open"
assert_contains "$T_ERR" "ok (b)" "check (b) passes with the closed release issue"
stub_milestone "$({
	printf '%s\n' "$CLOSED_RELEASE"
	issue 7 'Fix for the patch' 'type:bug'
} | as_array)"
run "$RELEASE" --dry-run v0.1.0
assert_rc 1 "an open issue still blocks next to a closed release issue"
assert_contains "$T_ERR" '#7 "Fix for the patch"' "the open issue is named"
stub_milestone "$({
	printf '%s\n' "$CLOSED_RELEASE"
	issue 20 'Release v0.1.0 patch v0.1.1' ''
	issue 21 'Release v0.1.0 patch v0.1.2' ''
} | as_array)"
run "$RELEASE" --dry-run v0.1.0
assert_rc 1 "two open release issues are ambiguous next to a closed one"
assert_contains "$T_ERR" "release issue ambiguous" "message for two open release issues"
stub_milestone "$({
	printf '%s\n' "$CLOSED_RELEASE"
	issue 20 'Release v0.1.0 patch v0.1.1' ''
} | as_array)"
run "$RELEASE" --dry-run v0.1.0
assert_rc 0 "the open release issue of the patch is exempt next to the closed one"
stub_milestone "$(printf '%s\n' "$CLOSED_RELEASE" | as_array)"

# ==================================================================================================================
echo "# --dry-run"
run "$RELEASE" --dry-run v0.1.0
assert_rc 0 "dry run in the complete state"
for check in "(a)" "(b)" "(c)" "(d)" "(e)"; do
	assert_contains "$T_ERR" "ok $check" "dry run lists check $check"
done
assert_contains "$T_OUT" "git tag -a v0.1.0 -m \"Release v0.1.0\" $MAIN_1" "dry run prints the tag command on the SHA of origin/main"
assert_contains "$T_OUT" "git push origin refs/tags/v0.1.0" "dry run prints the push command"
assert_no_tag "after the dry run"
run "$RELEASE" v0.1.0 --dry-run
assert_rc 0 "the option may follow the version"
assert_no_tag "after the dry run with the option last"

stub_milestone "$OPEN_ISSUES"
run "$RELEASE" --dry-run v0.1.0
assert_rc 1 "dry run reports a failing check"
assert_not_contains "$T_OUT" "git tag" "dry run prints no command after a failed check"
stub_milestone "$ONLY_RELEASE"

# ==================================================================================================================
echo "# The tag"
# Local HEAD elsewhere: the tag sits on origin/main, not on what happens to be checked out.
git -C "$CLONE" checkout -q -b feature/other
git -C "$CLONE" commit -q --allow-empty -m "feat: work on another branch"
run "$RELEASE" v0.1.0
assert_rc 0 "all checks pass: the tag is set"
assert_eq "v0.1.0 $MAIN_1" "$(cat "$T_OUT")" "output names tag and SHA of origin/main"
assert_eq "v0.1.0" "$(origin_tags '*')" "exactly v0.1.0 on the remote"
assert_eq "$MAIN_1" "$(git -C "$ORIGIN" rev-parse 'refs/tags/v0.1.0^{commit}')" "the tag points to the SHA of origin/main"
assert_eq "tag" "$(git -C "$ORIGIN" cat-file -t refs/tags/v0.1.0)" "the tag is annotated"
assert_eq "Release v0.1.0" "$(git -C "$ORIGIN" tag -l --format='%(contents:subject)' v0.1.0)" "tag message"
assert_eq "$MAIN_1" "$(git -C "$CLONE" rev-parse 'refs/tags/v0.1.0^{commit}')" "the local tag points to the same SHA"
assert_eq "0" "$(requests_matching '^(POST|PUT|PATCH|DELETE) ')" "read-only API calls only"
assert_not_contains "$STUB_API_DIR/argv.log" "$TOKEN" "token not in the curl arguments"

echo "# Reruns"
run "$RELEASE" v0.1.0
assert_rc 1 "second run refused"
assert_contains "$T_ERR" "already exists locally" "second run: clear message"
assert_eq "$MAIN_1" "$(git -C "$ORIGIN" rev-parse 'refs/tags/v0.1.0^{commit}')" "the tag stays unchanged"
git -C "$CLONE" tag -d v0.1.0 >/dev/null
run "$RELEASE" v0.1.0
assert_rc 1 "the tag is refused after local deletion"
assert_contains "$T_ERR" "already exists on the remote" "after local deletion: clear message"
assert_eq "" "$(git -C "$CLONE" tag --list)" "the fetch does not bring the remote tag back"

echo "# Failed push"
# The remote refuses the tag: no half state remains, the local tag is removed again.
mkdir -p "$ORIGIN/hooks"
printf '#!/bin/sh\nexit 1\n' >"$ORIGIN/hooks/pre-receive"
chmod +x "$ORIGIN/hooks/pre-receive"
git -C "$ORIGIN" tag -d v0.1.0 >/dev/null
run "$RELEASE" v0.1.0
assert_rc 1 "a refused push fails"
assert_contains "$T_ERR" "push of v0.1.0 failed" "message for the refused push"
assert_eq "" "$(git -C "$CLONE" tag --list)" "the local tag is removed after the failed push"
assert_eq "" "$(origin_tags '*')" "no tag on the remote after the failed push"
rm -f "$ORIGIN/hooks/pre-receive"
run "$RELEASE" v0.1.0
assert_rc 0 "a rerun after the failed push converges"
assert_eq "v0.1.0" "$(origin_tags '*')" "the tag is on the remote after the rerun"

echo "# Patch release v0.1.1 after the release issue was closed"
printf '# Changes\n\n## [0.1.1] - 2026-11-03\n\n- Fix\n\n## [0.1.0] - 2026-10-27\n\n- Start\n' >"$PUSHER/CHANGELOG.md"
main_commit "docs: CHANGELOG with the patch section"
MAIN_2=$(origin_main)
git -C "$CLONE" checkout -q main
git -C "$CLONE" pull -q --ff-only origin main 2>/dev/null
stub_milestone "$(printf '%s\n' "$CLOSED_RELEASE" | as_array)"
stub_route GET '/releases/tags/v0\.1\.0$' 404 '{"message":"release does not exist"}'
run "$RELEASE" v0.1.1
assert_rc 1 "an unpublished earlier release blocks the patch release (#610)"
assert_contains "$T_ERR" "bin/release-publish.sh v0.1.0 $MAIN_1" "refusal prints the backfill command"
assert_eq "" "$(origin_tags 'v0.1.1')" "no patch tag after the refusal"
stub_milestone "$(printf '%s\n' "$CLOSED_RELEASE" | as_array)"
stub_route GET '/releases/tags/v0\.1\.0$' 200 '{"tag_name":"v0.1.0","draft":false,"prerelease":false}'
run "$RELEASE" v0.1.1
assert_rc 0 "the patch release is tagged although the release issue of the milestone is closed"
assert_eq "v0.1.1 $MAIN_2" "$(cat "$T_OUT")" "output names the patch tag and the SHA of origin/main"
assert_eq "$MAIN_2" "$(git -C "$ORIGIN" rev-parse 'refs/tags/v0.1.1^{commit}')" "v0.1.1 points to origin/main"
assert_eq "$MAIN_1" "$(git -C "$ORIGIN" rev-parse 'refs/tags/v0.1.0^{commit}')" "v0.1.0 stays unchanged"

finish
