#!/bin/bash
# Replay two starter adoptions without a remote or a mutable Git repository.
. "$(dirname "$0")/lib.sh"
. "$T_ROOT/bin/lib/review-authors.sh"
BASIC_ROOT=$T_DIR
info() { printf '%s\n' "$*" >&2; }
base=$(printf '%040d' 1)
old=$(printf '%040d' 2)
first=$(printf '%040d' 3)
new=$(printf '%040d' 4)
tip=$(printf '%040d' 5)
project=$(printf '%040d' 6)
tree=$(printf '%040d' 7)
jq -nc --args '$ARGS.positional | map({sha:.,commit:{author:{name:"a",email:"a"},committer:{name:"b",email:"b"},message:"test"}})' \
	"$old" "$first" "$project" "$new" "$tip" >"$T_DIR/commits"

# The project edit between merges must still count against reviewer independence.
git() {
	shift 2
	case "$*" in
	'rev-parse --is-shallow-repository') echo false ;;
	'fetch -q --no-tags --no-write-fetch-head origin refs/pull/5/head:refs/reviews/5/'?*) fetched_ref=${6#*:} ;;
	fetch\ *) : ;;
	"show-ref --verify --hash ${fetched_ref:-}") echo "$tip" ;;
	"update-ref -d ${fetched_ref:-}") unset fetched_ref ;;
	'rev-parse --verify refs/remotes/origin/develop') echo "$base" ;;
	'remote get-url upstream') echo fixture ;;
	ls-remote\ *)
		printf '%s\trefs/tags/%s^{}\n' "$old" "$advertised"
		printf '%s\trefs/tags/v3.8.1\n' "$new"
		printf '%s\trefs/tags/v3.7.9\n' "$base"
		;;
	"merge-base --is-ancestor $old refs/remotes/upstream/main") : ;;
	"merge-base --is-ancestor $new refs/remotes/upstream/main") : ;;
	"merge-base --is-ancestor $old $new") [ "$related" = yes ] ;;
	"show $tip:.starter.lock") jq -nc --arg s "$new" '{upstreamTag:"v3.8.1",upstreamCommit:$s}' ;;
	"show $first:.starter.lock") jq -nc --arg s "$old" --arg t "$recorded" '{upstreamTag:$t,upstreamCommit:$s}' ;;
	"rev-list $tip ^$base") printf '%s\n' "$tip" "$project" "$first" "$new"
		if [ "$inherited" = no ]; then echo "$old"; fi ;;
	"rev-list $tip ^$base ^$new") printf '%s\n' "$tip" "$project" "$first" ;;
	"rev-list --reverse --first-parent --min-parents=2 $tip ^$base ^$new") printf '%s\n' "$first" "$tip" ;;
	"rev-list --parents -n 1 $tip") echo "$tip $project $new" ;;
	"rev-list --parents -n 1 $first") echo "$first $base $parent" ;;
	"merge-base --is-ancestor $base $new") : ;;
	merge-tree\ *) printf '%s\0' "$tree" ;;
	"cat-file -e $tree^{tree}" | diff\ *) : ;;
	*) return 1 ;;
	esac
}
evidence() {
	local metadata
	metadata=$(jq -nc --arg h "$tip" --arg t "$1" '{base:{ref:"develop"},head:{sha:$h,ref:("starter/update-"+$t)}}')
	starter_update_evidence 5 "$metadata" "$T_DIR/commits" "$T_DIR/proof"
}
advertised=v3.8.0 parent=$old recorded=v3.8.0 related=yes inherited=no
run evidence v3.8.0
assert_rc 0 'the first tag still names the branch after the second adoption'
assert_eq v3.8.1 "$(cat "$T_DIR/proof/starter-tag")" 'review names the latest release'
assert_eq "$first $project $tip" "$(jq -r 'map(.sha) | join(" ")' "$T_DIR/proof/authored.json")" 'both merges and the edit remain authored'
run evidence v3.8.1
assert_rc 0 'the current release name remains valid'
assert_contains "$T_DIR/proof/resolution.diff" "Adoption v3.8.0 ($first)" 'renaming the branch preserves the first adoption'
advertised=v3.8.1-test.1 run evidence v3.8.1
assert_rc 0 'a stable head can include a test adoption'
assert_contains "$T_DIR/proof/resolution.diff" "Adoption v3.8.1-test.1 ($first)" 'the test adoption is reviewed too'
run evidence v3.7.9
assert_rc 1 'a foreign branch name is refused'
parent=$base run evidence v3.8.0
assert_rc 1 'the first lock alone proves nothing'
recorded=v3.7.9 run evidence v3.8.0
assert_rc 1 'the first merge must record the branch tag'
related=no run evidence v3.8.0
assert_rc 1 'the earlier release must be an ancestor of the current release'
jq --arg s "$old" 'map(select(.sha != $s))' "$T_DIR/commits" >"$T_DIR/inherited"
mv "$T_DIR/inherited" "$T_DIR/commits"
inherited=yes run evidence v3.8.0
assert_rc 1 'a release already on develop cannot establish the start of this update'
assert_contains "$T_ROOT/docs/runbooks/agent-operations.md" 'original branch name' 'the runbook explains the earlier tag'
assert_not_contains "$T_ROOT/docs/runbooks/agent-operations.md" 'must match that version' 'the head lock may advance'
finish
