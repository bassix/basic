#!/bin/bash
# Test for bin/release-publish.sh (R-14-12) against the curl stub and a temp Git repository: the CHANGELOG section
# comes from the git object of the SHA (not the working tree), an empty or missing section is refused, an existing
# release is left alone, and the request carries tag, SHA, name, body, draft=false and prerelease=false.
set -u
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"

export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
PUBLISH="$T_ROOT/bin/release-publish.sh"
REPO_DIR="$T_DIR/repo"
export BASIC_ROOT="$REPO_DIR" GITEA_URL=https://gitea.test GITEA_OWNER=owner GITEA_REPO=repo GITEA_TOKEN=test-token-123

git init -q "$REPO_DIR"
git -C "$REPO_DIR" config user.name "Test Human"
git -C "$REPO_DIR" config user.email "test@example.invalid"
git -C "$REPO_DIR" config commit.gpgsign false
git -C "$REPO_DIR" config tag.gpgsign false

commit_changelog() { # $1: content (printf format); prints the SHA
	printf "$1" >"$REPO_DIR/CHANGELOG.md"
	git -C "$REPO_DIR" add CHANGELOG.md
	git -C "$REPO_DIR" commit -q -m "docs: changelog"
	git -C "$REPO_DIR" rev-parse HEAD
}

stub_publish() { # $1: status of GET releases/tags (200 = release exists)
	stub_api_init
	stub_route GET '/releases/tags/v0\.1\.0$' "$1" '{"message":"release does not exist"}'
	stub_route POST '/releases$' 201 '{"id":3,"html_url":"https://gitea.test/owner/repo/releases/tag/v0.1.0"}'
}
posted() { jq -r "$1" "$(ls "$STUB_API_DIR"/bodies/*.json | tail -n 1)"; }

echo "# Inputs"
SHA=$(commit_changelog '# Changes\n\n## [0.1.0] - 2026-10-24\n\n- First release\n- Second line\n\n### Fixed\n\n- A fix\n\n## [0.0.9]\n\n- Older entry\n')
stub_publish 404
run "$PUBLISH"
assert_rc 1 "without arguments"
assert_contains "$T_ERR" "Usage: bin/release-publish.sh" "usage message"
run "$PUBLISH" v0.1 "$SHA"
assert_rc 1 "invalid version"
run "$PUBLISH" v0.1.0 abc123
assert_rc 1 "invalid SHA"
assert_contains "$T_ERR" "SHA 'abc123' is invalid" "message for the invalid SHA"
assert_eq "0" "$(requests_matching '.')" "no API call after input errors"

echo "# Section from the git object"
printf 'working tree only\n' >"$REPO_DIR/CHANGELOG.md"
stub_publish 404
run "$PUBLISH" v0.1.0 "$SHA"
assert_rc 0 "release created"
assert_eq "1" "$(requests_matching '^POST /api/v1/repos/owner/repo/releases$')" "one POST to /releases"
assert_eq "v0.1.0" "$(posted .tag_name)" "tag_name"
assert_eq "$SHA" "$(posted .target_commitish)" "target_commitish is the SHA"
assert_eq "v0.1.0" "$(posted .name)" "name"
assert_eq "false" "$(posted .draft)" "draft false"
assert_eq "false" "$(posted .prerelease)" "prerelease false"
BODY=$(posted .body)
assert_eq "- First release
- Second line

### Fixed

- A fix" "$BODY" "body is the section without heading, up to the next ## heading, trimmed"
assert_contains "$T_ERR" "releases/tag/v0.1.0" "URL of the release reported"
git -C "$REPO_DIR" checkout -q -- CHANGELOG.md

echo "# Heading variants"
for heading in '## v0.1.0' '## [v0.1.0]' '## [0.1.0]'; do
	SHA_V=$(commit_changelog "# Changes\n\n$heading\n\n- Entry for $heading\n")
	stub_publish 404
	run "$PUBLISH" v0.1.0 "$SHA_V"
	assert_rc 0 "heading '$heading' accepted"
	assert_eq "- Entry for $heading" "$(posted .body)" "body for '$heading'"
done
SHA_X=$(commit_changelog '# Changes\n\n## [0.1.00]\n\n- Not this one\n\n## [10.1.0]\n\n- Nor this\n')
stub_publish 404
run "$PUBLISH" v0.1.0 "$SHA_X"
assert_rc 1 "heading of a similar version does not match"
assert_contains "$T_ERR" "no non-empty section" "message for the missing section"
assert_eq "0" "$(requests_matching '^POST ')" "no release without a section"

echo "# Refusals"
SHA_E=$(commit_changelog '# Changes\n\n## [0.1.0] - 2026-10-24\n\n\n## [0.0.9]\n\n- Older\n')
stub_publish 404
run "$PUBLISH" v0.1.0 "$SHA_E"
assert_rc 1 "empty section refused"
assert_contains "$T_ERR" "no non-empty section" "message for the empty section"
assert_eq "0" "$(requests_matching '^POST ')" "no release for an empty section"

git -C "$REPO_DIR" rm -q CHANGELOG.md
git -C "$REPO_DIR" commit -q -m "chore: drop changelog"
SHA_N=$(git -C "$REPO_DIR" rev-parse HEAD)
run "$PUBLISH" v0.1.0 "$SHA_N"
assert_rc 1 "no CHANGELOG.md in the commit"
assert_contains "$T_ERR" "CHANGELOG.md missing" "message for the missing file"

git -C "$REPO_DIR" tag v0.1.0 "$SHA"
stub_publish 404
run "$PUBLISH" v0.1.0 "$SHA_V"
assert_rc 1 "local tag on a different commit refused"
assert_contains "$T_ERR" "points to" "message for the tag mismatch"
run "$PUBLISH" v0.1.0 "$SHA"
assert_rc 0 "tag on the same commit passes"
git -C "$REPO_DIR" tag -d v0.1.0 >/dev/null

echo "# Existing release and API error"
stub_publish 200
stub_route GET '/releases/tags/v0\.1\.0$' 200 '{"id":3}'
run "$PUBLISH" v0.1.0 "$SHA"
assert_rc 0 "existing release: exit 0"
assert_contains "$T_ERR" "already exists" "message for the existing release"
assert_eq "0" "$(requests_matching '^POST ')" "existing release: no POST"

for kind in draft prerelease; do
	stub_api_init
	stub_route GET '/releases/tags/v0\.1\.0$' 200 "{\"id\":3,\"$kind\":true}"
	stub_route POST '/releases$' 201 '{"id":4}'
	run "$PUBLISH" v0.1.0 "$SHA"
	assert_rc 1 "existing release that is a $kind: error"
	assert_contains "$T_ERR" "is a draft or prerelease" "message for the existing $kind"
	assert_eq "0" "$(requests_matching '^POST ')" "existing $kind: no POST"
done
stub_api_init
stub_route GET '/releases/tags/v0\.1\.0$' 200 '{"id":3,"draft":false,"prerelease":false}'
run "$PUBLISH" v0.1.0 "$SHA"
assert_rc 0 "existing published release with explicit flags: exit 0"

stub_api_init
stub_route GET '/releases/tags/v0\.1\.0$' 404 '{"message":"none"}'
stub_route POST '/releases$' 500 '{"message":"broken"}'
run "$PUBLISH" v0.1.0 "$SHA"
assert_rc 1 "API error while creating"
assert_contains "$T_ERR" "could not be created" "message for the API error"
assert_not_contains "$T_ERR" "test-token-123" "token not in the output"

finish
