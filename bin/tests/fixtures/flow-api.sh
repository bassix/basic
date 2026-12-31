#!/bin/bash
# Fake gitea_api: stateful formal reviews, JSON requests captured without network.
set -euo pipefail
printf '%s %s\n' "$1" "$2" >>"$BASIC_ROOT/api.calls"
path=${2%%\?*}
if [ -n "${3:-}" ]; then cp "$3" "$BASIC_ROOT/last-body.json"; fi
case "$1 $path" in
'GET /user')
	login=claude-bot
	[ "${GITEA_TOKEN_VAR:-}" != GITEA_TOKEN_CODEX ] || login=codex-bot
	[ "${GITEA_TOKEN_VAR:-}" != GITEA_TOKEN_AGY ] || login=agy-bot
	jq -n --arg u "${FAKE_LOGIN:-$login}" --argjson a "${FAKE_ADMIN:-false}" '{login:$u,is_admin:$a}' ;;
'GET /repos/test/basic/pulls')
	if [ "${FAKE_MIXED:-0}" = 1 ]; then printf '[{"number":6},{"number":5}]'
	elif [ "${FAKE_SECOND_PR:-0}" = 1 ]; then printf '[{"number":5},{"number":6}]'
	else printf '[{"number":5}]'; fi ;;
'GET /repos/test/basic/pulls/5')
	if [ "${FAKE_HEAD_RACE:-0}" = 1 ] && [ -f "$BASIC_ROOT/read-head" ]; then
		jq '.head.sha="2222222222222222222222222222222222222222"' "$BASIC_ROOT/pr.json"
	elif [ "${FAKE_TARGET_RACE:-0}" = 1 ] && [ -f "$BASIC_ROOT/read-head" ]; then
		jq ' .base.ref="malicious-base"' "$BASIC_ROOT/pr.json"
	else cat "$BASIC_ROOT/pr.json"; fi
	: >"$BASIC_ROOT/read-head" ;;
'GET /repos/test/basic/issues/comments/77') jq '.[] | select(.id == 77)' "$BASIC_ROOT/comments.json" ;;
'GET /repos/test/basic/pulls/6') jq '.number=6 | if env.FAKE_MIXED != "1" then .body="" else . end' "$BASIC_ROOT/pr.json" ;;
'GET /repos/test/basic/issues/6/comments' | 'GET /repos/test/basic/pulls/6/reviews') printf '[]' ;;
'GET /repos/test/basic/pulls/5/reviews') cat "$BASIC_ROOT/reviews.json" ;;
'GET /repos/test/basic/pulls/5/commits') if [ "${FAKE_ABA_AUTHORS:-0}" = 1 ]; then jq '.[].commit.committer.name="human"' "$BASIC_ROOT/commits.json"; else cat "$BASIC_ROOT/commits.json"; fi ;;
'GET /repos/test/basic/pulls/5/files') if [ "${FAKE_ABA_FILES:-0}" = 1 ]; then printf '[{"filename":"frontend/benign.ts"}]'; else cat "$BASIC_ROOT/files.json"; fi ;;
'GET /repos/test/basic/commits/'*/status)
	# Pages of 50 as Gitea serves them, `state` of the page alone; statuses.json replaces the two built-in contexts.
	page=1
	case "$2" in *'&page='*) page=${2##*page=} ;; esac
	[ "${FAKE_BAD_PAGE:-0}" != "$page" ] || exit 22
	# FAKE_MOVED=once|always: a later page repeats the first one, as when a status changed during the reading
	if [ "$page" = 2 ] && { [ "${FAKE_MOVED:-}" = always ] || { [ "${FAKE_MOVED:-}" = once ] && [ ! -f "$BASIC_ROOT/moved" ]; }; }; then
		: >"$BASIC_ROOT/moved"
		page=1
	fi
	if [ -f "$BASIC_ROOT/statuses.json" ]; then
		cat "$BASIC_ROOT/statuses.json"
	else
		jq -n --arg s "${FAKE_CI:-success}" '[{context:"checks",status:$s}] + (if env.FAKE_SKIPPED == "1" then [{context:(env.FAKE_SKIPPED_CONTEXT // "CI / Frontend · E2E admin (pull_request)"),status:"skipped"}] else [] end)'
	fi | jq --argjson p "$page" --arg sha "$(basename "${path%/status}")" --argjson end "${FAKE_END:-null}" '.[($p - 1) * 50:$p * 50] | {state: (if any(.[]; .status == "failure") then "failure" elif length == 0 or any(.[]; .status == "pending") then "pending" else "success" end),
		sha: $sha, total_count: length, statuses: (if length == 0 then null else . end)}
		| if .total_count == 0 and $end != null then $end else . end' ;;
'GET /repos/test/basic/pulls/5.diff') if [ "${FAKE_ABA_DIFF:-0}" = 1 ]; then printf 'diff --git a/benign.ts b/benign.ts\n+wrong head B\n'; else printf 'diff --git a/page.ts b/page.ts\n+feature\n'; fi ;;
'GET /repos/test/basic/issues/9') cat "$BASIC_ROOT/issue.json" ;;
'GET /repos/test/basic/issues/5/comments' | 'GET /repos/test/basic/issues/9/comments')
	case "$2" in
	*'limit=50&page='*) jq --argjson page "${2##*page=}" '.[($page - 1) * 50:$page * 50]' "$BASIC_ROOT/comments.json" ;;
	*) cat "$BASIC_ROOT/comments.json" ;;
	esac ;;
'POST /repos/test/basic/pulls/5/reviews')
	jq -s '.[0] as $old | $old + [.[1] | .state=.event | .user={login:(if env.GITEA_TOKEN_VAR == "GITEA_TOKEN_CODEX" then "codex-bot" elif env.GITEA_TOKEN_VAR == "GITEA_TOKEN_AGY" then "agy-bot" else "claude-bot" end)} | .id=($old | length) + 1]' "$BASIC_ROOT/reviews.json" "$3" >"$BASIC_ROOT/updated.json"
	mv "$BASIC_ROOT/updated.json" "$BASIC_ROOT/reviews.json"
	[ "${FAKE_REVIEW_REPLY_LOST:-0}" = 0 ] || exit 1
	jq '.[-1]' "$BASIC_ROOT/reviews.json" ;;
'POST /repos/test/basic/issues/5/comments') cat "$3" >>"$BASIC_ROOT/posted-comments" ;;
'POST /repos/test/basic/issues/9/comments') : ;;
'POST /repos/test/basic/pulls/5/merge')
	if [ "${FAKE_MERGE_FAIL:-0}" != 0 ]; then
		printf 'curl: (22) The requested URL returned error: 405\n' >&2
		exit 22
	fi
	cp "$3" "$BASIC_ROOT/merge.json" ;;
'DELETE /repos/test/basic/pulls/5/merge') : ;;
*) printf 'Unexpected fake API call: %s %s\n' "$1" "$path" >&2; exit 1 ;;
esac
