#!/bin/bash
# Test for bin/lib/release-guard.sh (#610) against the curl stub and a temp Git repository: a reachable vX.Y.Z tag
# without a published Gitea release (missing, draft or prerelease) is refused with the backfill command; the clean
# case and the excluded tag pass; a tag that is not reachable from the ref is ignored.
set -u
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"

export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
REPO_DIR="$T_DIR/repo"
export BASIC_ROOT="$REPO_DIR" GITEA_URL=https://gitea.test GITEA_OWNER=owner GITEA_REPO=repo GITEA_TOKEN=test-token-123
git init -q -b main "$REPO_DIR"
git -C "$REPO_DIR" config user.name "Test Human"
git -C "$REPO_DIR" config user.email "test@example.invalid"
git -C "$REPO_DIR" config commit.gpgsign false
git -C "$REPO_DIR" config tag.gpgsign false
git -C "$REPO_DIR" commit -q --allow-empty -m one
git -C "$REPO_DIR" tag -a v0.1.0 -m v0.1.0
git -C "$REPO_DIR" commit -q --allow-empty -m two
git -C "$REPO_DIR" tag -a v0.2.0 -m v0.2.0
git -C "$REPO_DIR" tag -a v0.2.0-test.1 -m candidate
SHA1=$(git -C "$REPO_DIR" rev-parse v0.1.0^{commit})
SHA2=$(git -C "$REPO_DIR" rev-parse v0.2.0^{commit})
git -C "$REPO_DIR" checkout -q -b side
git -C "$REPO_DIR" commit -q --allow-empty -m side
git -C "$REPO_DIR" tag -a v0.3.0 -m unreachable
git -C "$REPO_DIR" checkout -q main

# shellcheck source=../lib/common.sh
. "$T_ROOT/bin/lib/common.sh"
# shellcheck source=../lib/release-guard.sh
. "$T_ROOT/bin/lib/release-guard.sh"

PUBLISHED='{"tag_name":"%s","draft":false,"prerelease":false}'
echo "# Clean case"
stub_api_init
stub_route GET '/releases/tags/v0\.1\.0$' 200 "$(printf "$PUBLISHED" v0.1.0)"
stub_route GET '/releases/tags/v0\.2\.0$' 200 "$(printf "$PUBLISHED" v0.2.0)"
run require_published_releases main
assert_rc 0 "all reachable tags published"
assert_eq "2" "$(requests_matching '^GET /api/v1/repos/owner/repo/releases/tags/')" "one lookup per tag, no list, no candidate or unreachable tag"

echo "# Tag without a release"
stub_api_init
stub_route GET '/releases/tags/v0\.1\.0$' 200 "$(printf "$PUBLISHED" v0.1.0)"
stub_route GET '/releases/tags/v0\.2\.0$' 404 '{"message":"release does not exist"}'
run require_published_releases main
assert_rc 1 "missing release is refused"
assert_contains "$T_ERR" "bin/release-publish.sh v0.2.0 $SHA2" "backfill command for the missing tag"
assert_not_contains "$T_ERR" "release-publish.sh v0.1.0" "published tag not named"
run require_published_releases main v0.2.0
assert_rc 0 "the excluded tag is not checked"

echo "# Draft and prerelease"
stub_api_init
stub_route GET '/releases/tags/v0\.1\.0$' 200 '{"tag_name":"v0.1.0","draft":true,"prerelease":false}'
stub_route GET '/releases/tags/v0\.2\.0$' 200 '{"tag_name":"v0.2.0","draft":false,"prerelease":true}'
run require_published_releases main
assert_rc 1 "draft and prerelease are refused"
assert_contains "$T_ERR" "bin/release-publish.sh v0.1.0 $SHA1" "draft named with backfill command"
assert_contains "$T_ERR" "bin/release-publish.sh v0.2.0 $SHA2" "prerelease named with backfill command"

echo "# Tag only on the remote (pushed from another checkout)"
ORIGIN_DIR="$T_DIR/origin.git"
git clone -q --bare "$REPO_DIR" "$ORIGIN_DIR"
git -C "$REPO_DIR" remote add origin "$ORIGIN_DIR"
OTHER_DIR="$T_DIR/other"
git clone -q "$ORIGIN_DIR" "$OTHER_DIR"
git -C "$OTHER_DIR" config user.name "Test Human"
git -C "$OTHER_DIR" config user.email "test@example.invalid"
git -C "$OTHER_DIR" commit -q --allow-empty -m three
git -C "$OTHER_DIR" tag -a v0.4.0 -m v0.4.0
git -C "$OTHER_DIR" push -q origin main v0.4.0
git -C "$REPO_DIR" fetch -q --no-tags origin "+refs/heads/main:refs/remotes/origin/main"
SHA4=$(git -C "$OTHER_DIR" rev-parse v0.4.0^{commit})
stub_api_init
stub_route GET '/releases/tags/v0\.1\.0$' 200 "$(printf "$PUBLISHED" v0.1.0)"
stub_route GET '/releases/tags/v0\.2\.0$' 200 "$(printf "$PUBLISHED" v0.2.0)"
stub_route GET '/releases/tags/v0\.4\.0$' 404 '{"message":"release does not exist"}'
run require_published_releases refs/remotes/origin/main
assert_rc 1 "a tag that exists only on the remote is read and refused"
assert_contains "$T_ERR" "bin/release-publish.sh v0.4.0 $SHA4" "remote-only tag named with backfill command"

echo "# Remote tags not readable"
git -C "$REPO_DIR" remote set-url origin "$T_DIR/missing.git"
stub_api_init
run require_published_releases refs/remotes/origin/main
assert_rc 1 "an unreadable remote refuses instead of passing"
assert_contains "$T_ERR" "cannot be read" "the refusal names the unreadable remote"

finish
