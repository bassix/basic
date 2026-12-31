#!/bin/bash
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/lib/common.sh"
. "$T_ROOT/bin/lib/review-authors.sh"
. "$T_ROOT/bin/lib/review-snapshot.sh"
require_cmd git jq
export BASIC_ROOT="$T_DIR/controller"
REPO=/repos/test/basic
mkdir -p "$T_DIR/source/mcr" "$T_DIR/source/frontend" "$BASIC_ROOT" "$T_DIR/snapshot"
git -C "$T_DIR/source" init -q
git -C "$T_DIR/source" config user.name codex-bot
git -C "$T_DIR/source" config user.email codex-bot@example.invalid
printf 'base\n' >"$T_DIR/source/mcr/server.js"
printf 'base\n' >"$T_DIR/source/frontend/page.ts"
git -C "$T_DIR/source" add .
git -C "$T_DIR/source" commit -qm base
base=$(git -C "$T_DIR/source" rev-parse HEAD)
printf 'unreviewed-sensitive-head-A\n' >"$T_DIR/source/mcr/server.js"
git -C "$T_DIR/source" commit -qam head-A
head_a=$(git -C "$T_DIR/source" rev-parse HEAD)
git -C "$T_DIR/source" checkout -qb benign "$base"
printf 'benign-head-B\n' >"$T_DIR/source/frontend/page.ts"
git -C "$T_DIR/source" -c user.name=human commit -qam head-B
head_b=$(git -C "$T_DIR/source" rev-parse HEAD)
git -C "$BASIC_ROOT" init -q
git -C "$BASIC_ROOT" remote add origin "$T_DIR/source"
jq -n --arg a "$head_a" --arg b "$base" '{head:{sha:$a},base:{ref:"develop",sha:$b}}' >"$T_DIR/pr.json"
gitea_api() {
	local sha=${2##*/}
	[ "$1:$2" = "GET:$REPO/commits/$head_a" ] || return 1
	jq -n --arg s "${FAKE_COMMIT_SHA:-$sha}" '[{sha:$s,commit:{author:{name:"codex-bot",email:"codex-bot@example.invalid"},committer:{name:"codex-bot",email:"codex-bot@example.invalid"},message:"head-A"},author:{login:"codex-bot"},committer:{login:"codex-bot"}}] | .[0]'
}
# The mutable source branch is already B; only A's immutable objects may count.
run flow_snapshot "$T_DIR/pr.json" "$T_DIR/snapshot"
assert_rc 0 'immutable object acquisition succeeds while branch points to B'
assert_contains "$T_DIR/snapshot/diff" unreviewed-sensitive-head-A 'review receives actual A, not benign B'
assert_not_contains "$T_DIR/snapshot/diff" benign-head-B 'mutable B diff never leaks into A evidence'
assert_eq mcr/server.js "$(jq -r '.[0].filename' "$T_DIR/snapshot/files.json")" 'immutable paths classify A as MCR'
assert_eq codex-bot "$(jq -r '.[0].author.login' "$T_DIR/snapshot/commits.json")" 'immutable commit identity retains source author'
assert_eq "$head_a" "$(jq -r .head "$T_DIR/snapshot/source.json")" 'receipt binds exact A hash'
assert_eq "$base" "$(jq -r .base "$T_DIR/snapshot/source.json")" 'receipt binds exact intended base hash'
git -C "$T_DIR/source" checkout -q "$head_a"
assert_eq "$head_a" "$(git -C "$T_DIR/source" rev-parse HEAD)" 'branch may return to A without changing acquired evidence'
mkdir "$T_DIR/wrong-commit"
FAKE_COMMIT_SHA=$head_b run flow_snapshot "$T_DIR/pr.json" "$T_DIR/wrong-commit"
assert_rc 1 'API commit response for another immutable SHA is rejected'
assert_eq 0 "$(git -C "$BASIC_ROOT" count-objects -v | sed -n 's/^count: //p')" 'shared/controller object store remains untouched'
mkdir "$T_DIR/canary" "$T_DIR/hostile-env"
git -C "$T_DIR/canary" init -q
before=$(git -C "$T_DIR/canary" count-objects -v)
GIT_DIR="$T_DIR/canary/.git" GIT_WORK_TREE="$T_DIR/canary" GIT_OBJECT_DIRECTORY="$T_DIR/canary/.git/objects" GIT_INDEX_FILE="$T_DIR/canary/.git/foreign-index" \
	GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.bare GIT_CONFIG_VALUE_0=false run flow_snapshot "$T_DIR/pr.json" "$T_DIR/hostile-env"
assert_rc 0 'hostile inherited Git context cannot redirect immutable acquisition'
assert_eq "$before" "$(git -C "$T_DIR/canary" count-objects -v)" 'foreign canary object store is unchanged'
assert_eq 0 "$(count_files "$T_DIR/canary/.git" foreign-index)" 'foreign canary index is not written'
finish
