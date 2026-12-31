# shellcheck shell=bash
# A private copy of the flow tools, with a local API and model processes only.
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
export BASIC_ROOT="$T_DIR/repo" GITEA_URL=https://gitea.test GITEA_OWNER=test GITEA_REPO=basic
export GITEA_TOKEN=claude-test-token GITEA_TOKEN_CODEX=codex-test-token
unset GITEA_TOKEN_CLAUDE AI_REVIEW_FALLBACK_FROM AI_REVIEW_DISPATCH AI_REVIEW_MCR
mkdir -p "$BASIC_ROOT/bin/lib" "$BASIC_ROOT/fakes"
cp "$T_ROOT/bin/lib/"{common,flow,review-authors,review-rounds,reviewer-availability,review-snapshot,journal}.sh "$BASIC_ROOT/bin/lib/"
cp "$T_ROOT/bin/lib/claude-review.md" "$BASIC_ROOT/bin/lib/"
cp "$T_ROOT/bin/"{factory-stop,pr-automerge,review-dispatch,ai-claude-review,review-independent}.sh "$BASIC_ROOT/bin/"
cp "$T_ROOT/bin/tests/fixtures/flow-api.sh" "$BASIC_ROOT/api"
cp "$T_ROOT/bin/tests/fixtures/flow-model.sh" "$BASIC_ROOT/bin/ai-codex.sh"
cp "$T_ROOT/bin/tests/fixtures/flow-model.sh" "$BASIC_ROOT/fakes/claude"
chmod +x "$BASIC_ROOT/api" "$BASIC_ROOT/bin/"*.sh "$BASIC_ROOT/fakes/claude"
printf '\ngitea_api() { "$BASIC_ROOT/api" "$@"; }\n' >>"$BASIC_ROOT/bin/lib/common.sh"
cp "$T_ROOT/bin/lib/factory_stop.py" "$BASIC_ROOT/bin/lib/"
cp "$T_ROOT/bin/lib/"independent-review.* "$BASIC_ROOT/bin/lib/"
cp "$T_ROOT/bin/tests/fixtures/independent-codex.py" "$BASIC_ROOT/fakes/native-codex"
export CODEX_BIN="$BASIC_ROOT/fakes/native-codex" CODEX_HOME="$BASIC_ROOT/native-home"
mkdir -p "$CODEX_HOME" "$BASIC_ROOT/mcr/server/metrics"
cp "$T_ROOT/mcr/server/metrics/velocity.mjs" "$BASIC_ROOT/mcr/server/metrics/"
printf '{}' >"$CODEX_HOME/auth.json"
printf '{"models":[{"slug":"gpt-6.1-terra","supported_reasoning_levels":[{"effort":"ultra"}]},{"slug":"gpt-6.1-sol","supported_reasoning_levels":[{"effort":"max"}]}]}' >"$CODEX_HOME/models_cache.json"
git -C "$BASIC_ROOT" init -q
export PATH="$BASIC_ROOT/fakes:$PATH"
SHA=1111111111111111111111111111111111111111
OTHER=2222222222222222222222222222222222222222
SCRIPT="$BASIC_ROOT/bin/$T_NAME.sh"

setup_flow() {
	rm -rf "$BASIC_ROOT/.cache"
	rm -f "$BASIC_ROOT/statuses.json" "$BASIC_ROOT/moved" "$BASIC_ROOT/merge.json" "$BASIC_ROOT/posted-comments" "$BASIC_ROOT/read-head"
	: >"$BASIC_ROOT/api.calls"
	: >"$BASIC_ROOT/model.calls"
	printf '{}' >"$BASIC_ROOT/native-mode.json"
	printf '[]' >"$BASIC_ROOT/reviews.json"
	printf '[{"filename":"frontend/page.ts"}]' >"$BASIC_ROOT/files.json"
	printf '[]' >"$BASIC_ROOT/comments.json"
	printf '%s' '{"number":9,"body":"Ready for review: PR #5\nStory points: 2","labels":[]}' >"$BASIC_ROOT/issue.json"
	jq -n --arg s "$SHA" '{number:5,state:"open",user:{login:"human"},base:{ref:"develop",sha:"3333333333333333333333333333333333333333"},head:{sha:$s,ref:"feature/9-test"},body:"Closes #9",labels:[]}' >"$BASIC_ROOT/pr.json"
	commit_model claude-bot
}

commit_model() {
	jq -n --arg u "$1" '[{sha:"abc",commit:{author:{name:"human",email:"a@example.invalid"},committer:{name:$u,email:"c@example.invalid"},message:"Feature"}}]' >"$BASIC_ROOT/commits.json"
}

approval() {
	jq -n --arg s "${1:-$SHA}" '[{id:1,user:{login:"codex-bot"},commit_id:$s,state:"APPROVED",dismissed:false,stale:false}]' >"$BASIC_ROOT/reviews.json"
}

mutate() {
	jq "$2" "$BASIC_ROOT/$1.json" >"$BASIC_ROOT/mutated.json"
	mv "$BASIC_ROOT/mutated.json" "$BASIC_ROOT/$1.json"
}

allocation() {
	mkdir -p "$BASIC_ROOT/.cache/review-dispatch/authors"
	jq -n --arg h "$SHA" '{pr:5,head:$h,source:"trusted fixture allocation",authors:[{provider:"codex-collaboration",model:"gpt-6-astra",session:"/root/fixture-author"}]}' >"$BASIC_ROOT/.cache/review-dispatch/authors/5-$SHA.json"
}

# Model immutable acquisition here; review-snapshot.test.sh exercises real Git
# objects, including a branch at B while the caller is bound to A.
cat >>"$BASIC_ROOT/bin/lib/review-snapshot.sh" <<'SNAPSHOT'
flow_snapshot() {
	local metadata=$1 directory=$2
	cp "$BASIC_ROOT/files.json" "$directory/files.json"
	cp "$BASIC_ROOT/commits.json" "$directory/commits.json"
	printf 'diff --git a/page.ts b/page.ts\n+feature\n' >"$directory/diff"
	jq --arg m "${FAKE_EFFECTIVE_BASE:-}" '{head:.head.sha,base:.base.sha,merge_base:(if $m == "" then .base.sha else $m end),target:.base.ref}' "$metadata" >"$directory/source.json"
	cp "$directory/source.json" "$BASIC_ROOT/acquired-source.json"
}
SNAPSHOT
