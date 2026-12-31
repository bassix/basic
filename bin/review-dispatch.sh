#!/bin/bash
# Persistent, serial review observer. State and logs never enter Git (#715).
set -euo pipefail
review_allowed() { "$(dirname "$0")/factory-stop.sh" check || return 7; }
stopped=0
review_allowed 2>/dev/null || stopped=1
# shellcheck source=lib/common.sh
. "$(dirname "$0")/lib/common.sh"
# shellcheck source=lib/review-authors.sh
. "$(dirname "$0")/lib/review-authors.sh"
# shellcheck source=lib/flow.sh
. "$(dirname "$0")/lib/flow.sh"
export AI_REVIEW_DISPATCH=1
if [ "$stopped" = 0 ]; then case "${AI_REVIEW_FALLBACK:-on}" in on | off) ;; *) die 'AI_REVIEW_FALLBACK must be on or off' ;; esac; fi
require_cmd jq curl
DIR=$(flow_state_dir)
SELF=$(cd "$(dirname "$0")" && pwd)/review-dispatch.sh
mkdir -p "$DIR"
umask 077
REPO=$(gitea_repo_path)

comment() {
	jq -n --arg b "$1" '{body:$b}' >"$WORK/comment.json"
	gitea_api POST "$REPO/issues/$PR/comments" "$WORK/comment.json" >/dev/null
}

# Bash/macOS watchdog: bound the whole Claude process group without GNU timeout.
claude_run() (
	limit=${AI_CLAUDE_REVIEW_TIMEOUT:-1800}
	case "$limit" in '' | *[!0-9]* | 0) return 1 ;; esac
	rm -f "$WORK/timeout"
	set -m
	review_allowed || return 7
	env ${scrub[@]+"${scrub[@]}"} claude -p --tools '' --strict-mcp-config --mcp-config '{"mcpServers":{}}' <"$WORK/prompt.md" >"$WORK/verdict.md" 2>"$WORK/claude.err" &
	child=$!
	set +m
	(
		i=0
		while [ "$i" -lt "$limit" ]; do
			sleep 1
			kill -0 "$child" 2>/dev/null || exit 0
			i=$((i + 1))
		done
		: >"$WORK/timeout"
		kill -TERM -- "-$child" 2>/dev/null || true
		sleep 1
		kill -KILL -- "-$child" 2>/dev/null || true
	) &
	watchdog=$!
	trap 'kill -KILL -- "-$child" 2>/dev/null || true; kill "$watchdog" 2>/dev/null || true; wait "$watchdog" 2>/dev/null || true' EXIT
	trap 'exit 143' TERM INT
	rc=0; wait "$child" || rc=$?
	[ ! -f "$WORK/timeout" ] || { wait "$watchdog" || true; return 6; }
	# Reserve 6 for this adapter's unavailability, never an arbitrary CLI failure.
	case "$rc" in 0) return 0 ;; 127) return 6 ;; *) return 1 ;; esac
)

# Only Claude's exact informational expiry notice is excluded from availability
# classification. Keep raw stderr intact; every other byte remains evidence.
claude_provider_errors() {
	python3 - "$1" <<'PY'
from datetime import date
from pathlib import Path
import re
import sys

notice = re.compile(
    rb"Warning: this sign-in ends between ([0-9]{4}-[0-9]{2}-[0-9]{2}) and "
    rb"([0-9]{4}-[0-9]{2}-[0-9]{2}) \(in (0|[1-9][0-9]*) (day|days) at the earliest\)\. "
    rb"Renewing it does not move those dates\. Run claude auth login before then, "
    rb"or use claude setup-token for unattended jobs\."
)
for line in Path(sys.argv[1]).read_bytes().splitlines(keepends=True):
    match = notice.fullmatch(line.rstrip(b"\n"))
    if match:
        try:
            earliest, latest = (date.fromisoformat(match[i].decode("ascii")) for i in (1, 2))
            days = int(match[3])
            if earliest <= latest and (match[4] == b"day") == (days == 1):
                continue
        except ValueError:
            pass
    sys.stdout.buffer.write(line)
PY
}

review() (
	model=$1; from=$2; rc=0
	printf 'provider-unavailable\n' >"$WORK/unavailable.reason"
	if flow_authored "$model"; then
		[ "$model:$MCR:$from" = 'codex:1:' ] || return 5
	fi
	flow_bot "$model" || return 1
	export AI_REVIEW_FALLBACK_FROM=$from AI_REVIEW_MCR=$MCR
	if [ "$model" = codex ]; then
		review_allowed || return 7
		"$BASIC_ROOT/bin/ai-codex.sh" review-pr "$PR" >"$WORK/reviewer.log" 2>&1 || rc=$?
	else
		{
			cat "$BASIC_ROOT/bin/lib/claude-review.md" || return 1
			printf '\nPR #%s, head %s.\n' "$PR" "$SHA"
			cat "$WORK/pr.json" "$WORK/issue.json" || return 1
			cat "$WORK/diff"
			backmerge_assignment "$WORK/backmerge" || return 5
			backmerge_assignment "$WORK/starter-update" || return 5
		} >"$WORK/prompt.md" || return 1
		scrub=()
		while IFS= read -r key; do scrub+=(-u "$key"); done < <(env | sed -n -E 's/^([A-Za-z0-9_]*(TOKEN|SECRET|PASSWORD|PASSWD|API_KEY)[A-Za-z0-9_]*)=.*/\1/p')
		claude_run || rc=$?
		[ "$rc" != 7 ] || return 7
		if [ "$rc" = 6 ]; then
			if [ -f "$WORK/timeout" ]; then printf 'timeout\n'; else printf 'missing-executable\n'; fi >"$WORK/unavailable.reason"
			return 6
		fi
		verdict=$(head -n 1 "$WORK/verdict.md" 2>/dev/null); valid=0
		case "$rc:$verdict" in
		0:APPROVED | 0:REQUEST_CHANGES) [ "$(grep -Ec '^Blocker IDs: .+' "$WORK/verdict.md")" != 1 ] || valid=1 ;;
		esac
		if [ "$valid" = 0 ]; then
			claude_provider_errors "$WORK/claude.err" >"$WORK/claude-availability.err" || return 1
			if flow_unavailable "$WORK/verdict.md" "$WORK/claude-availability.err"; then
				if grep -iq 'weekly limit' "$WORK/verdict.md" "$WORK/claude.err"; then printf 'weekly-limit\n' >"$WORK/unavailable.reason"; fi
				return 6
			fi
			return 1
		fi
		review_allowed || return 7
		"$BASIC_ROOT/bin/ai-claude-review.sh" review-pr "$PR" "$SHA" "$verdict" "$WORK/verdict.md" >"$WORK/reviewer.log" 2>&1 || rc=$?
	fi
	# Policy refusals take precedence over provider markers, including in fallback.
	case "$rc" in 0 | 3 | 4) return 0 ;; 5 | 7) return "$rc" ;; 6 | 127) return 6 ;; esac
	return 1
)

independent() {
	local rc=0
	review_allowed || return 7
	"$BASIC_ROOT/bin/review-independent.sh" "$PR" "$1" "$2" "${3:-provider-unavailable}" >"$WORK/reviewer.log" 2>&1 || rc=$?
	case "$rc" in 0 | 3 | 4) return 0 ;; *) cat "$WORK/reviewer.log" >&2; return "$rc" ;; esac
}

manual_owned() {
	jq -se --arg s "$SHA" --argjson m "$MCR" --arg h "${AI_REVIEW_HUMAN_APPROVERS:-bassix}" '[.[][] | select(
				.user.login as $l | ["codex-bot", "claude-bot"] + ($h / ",") | index($l))
				| select([(.body // "" | scan("\\b[0-9a-f]{40}\\b"))] | index($s))
				| select((.body | test("(^|\n)manual[ -]review:"; "i")) or ($m == 1
					and (.user.login == "codex-bot" or .user.login == "claude-bot")
					and (.body | test("\\b(APPROVED|REQUEST_CHANGES)\\b"))))] | length > 0' \
				"$WORK/pr-comments.json" "$WORK/issue-comments.json" >/dev/null
}

review_failed() {
	if [ "$1" = 5 ]; then
		: >"$DIR/$PR-$SHA.guard"
		info "PO action: guard refusal for PR #$PR at $SHA; skipped, no fallback"
	else
		count=$((count + 1)); delay=60; n=1
		while [ "$n" -lt "$count" ] && [ "$delay" -lt 3600 ]; do delay=$((delay * 2)); n=$((n + 1)); done
		[ "$delay" -le 3600 ] || delay=3600
		printf '%s %s\n' "$count" "$(($(date +%s) + delay))" >"$DIR/$PR-$SHA.failure"
	fi
	return 1
}

dispatch() (
	PR=$1
	gitea_api GET "$REPO/pulls/$PR" >"$WORK/pr.json" || return 1
	flow_ready "$WORK/pr.json" || return 0
	SHA=$(jq -r .head.sha "$WORK/pr.json")
	printf '%s' "$SHA" | grep -Eq '^[0-9a-f]{40}$' || return 1
	count=0; retry=0
	if [ -f "$DIR/$PR-$SHA.failure" ]; then read -r count retry <"$DIR/$PR-$SHA.failure"; fi
	issue=$(jq -r '.body // ""' "$WORK/pr.json" | sed -nE 's/.*(Closes|Refs|Fixes) #([0-9]+).*/\2/p' | head -n 1)
	[ -n "$issue" ] || return 0
	gitea_api GET "$REPO/issues/$issue" >"$WORK/issue.json" || return 1
	gitea_list "$REPO/issues/$PR/comments" >"$WORK/pr-comments.json" || return 1
	gitea_list "$REPO/issues/$issue/comments" >"$WORK/issue-comments.json" || return 1
	{ jq -r '.body // ""' "$WORK/pr.json" "$WORK/issue.json";
		jq -r '.[].body' "$WORK/pr-comments.json" "$WORK/issue-comments.json"; } >"$WORK/signals" || return 1
	# A SHA-less hand-off refers to the PR's current head; an explicit SHA binds that marker.
	jq -Rse --arg s "$SHA" 'split("\n") | any(.[];
		select(test("^Ready for (review|approval):"))
		| [scan("\\b[0-9a-f]{40}\\b")] | length == 0 or all(.[]; . == $s))' "$WORK/signals" >/dev/null || return 0
	flow_snapshot "$WORK/pr.json" "$WORK" || return 1
	MCR=0
	if flow_mcr "$WORK/files.json"; then MCR=1; fi
	commits_valid "$WORK/commits.json" || return 1
	flow_backmerge || return 5
	source_author=$(flow_source_model) || return 5
	model=$(primary_reviewer "$source_author") || { review_failed 5; return 5; }
	[ "$MCR" = 0 ] || model=codex
	reviews=$(flow_reviews) || return 1
	# Only an explicit trusted ownership transfer retires an obsolete reservation.
	for comments in "$WORK/pr-comments.json" "$WORK/issue-comments.json"; do
		for release in "$DIR/releases/$PR-$SHA-"*.json; do
			[ -f "$release" ] || continue
			jq --slurpfile r "$release" 'map(select(.id != $r[0].comment_id or .body != $r[0].body))' "$comments" >"$comments.next" || return 1
			mv "$comments.next" "$comments"
		done
	done
	if [ "$MCR" = 1 ] && printf '%s' "$reviews" | jq -e --arg h "${AI_REVIEW_HUMAN_APPROVERS:-bassix}" \
		'any(.[]; .state == "APPROVED" and (.user.login as $u | $h | split(",") | index($u))) and all(.[]; .state != "REQUEST_CHANGES")' >/dev/null &&
		! flow_mcr_technical_valid; then
		# The existing human fills the designated role; it never substitutes for
		# the independent technical stage. The executor retains active locks.
		manual_owned && return 0
		[ "$(date +%s)" -ge "$retry" ] || return 0
		independent mcr-technical primary || { [ "$?" != 7 ] || return 7; review_failed 1; return 1; }
		reviews=$(flow_reviews) || return 1
	fi
	if [ "$(printf '%s' "$reviews" | jq length)" = 0 ]; then
		[ "$(date +%s)" -ge "$retry" ] || return 0
		[ ! -f "$DIR/$PR-$SHA.guard" ] || return 0
		holder=$(cat "${AI_CODEX_WORK:-$BASIC_ROOT/.cache/ai-codex}/review-$issue.lock/pid" 2>/dev/null || true)
		case "$holder" in '' | *[!0-9]*) ;; *) if kill -0 "$holder" 2>/dev/null; then return 0; fi ;; esac
		# Ownership suppresses another reviewer; only a usable formal approval can schedule a merge.
		gitea_list "$REPO/pulls/$PR/reviews" >"$WORK/reviews.json" || return 1
		if { [ ! -f "$DIR/receipts/$PR-$SHA-technical.json" ] && jq -e --arg s "$SHA" 'any(.[]; .commit_id == $s and (.dismissed != true) and (.stale != true)
			and (.state == "APPROVED" or .state == "REQUEST_CHANGES" or .state == "COMMENT")
			and (.user.login == "codex-bot" or .user.login == "claude-bot"))' "$WORK/reviews.json" >/dev/null; } ||
			manual_owned; then
			return 0
		fi
		review_allowed || return 7
		rc=0
		if [ "$MCR" = 1 ]; then
			if [ ! -f "$DIR/receipts/$PR-$SHA-technical.json" ]; then independent mcr-technical primary || rc=$?; fi
			if [ "$rc" = 0 ]; then
				reviews=$(flow_reviews) || return 1
				if ! printf '%s' "$reviews" | jq -e 'any(.[]; .state == "REQUEST_CHANGES")' >/dev/null; then independent mcr-approval designated || rc=$?; fi
			fi
		else review "$model" '' || rc=$?; fi
		if [ "$rc" != 0 ]; then
			[ "$rc" != 7 ] || return 7
			[ "$rc" = 6 ] || { review_failed "$rc"; return 1; }
			reviews=$(flow_reviews) || return 1
			[ "$(printf '%s' "$reviews" | jq length)" = 0 ] || return 0
			[ "${AI_REVIEW_FALLBACK:-on}" = on ] || { review_failed "$rc"; return 1; }
			review_allowed || return 7
			if jq -e 'any(.[]; .filename | test("^backend/|security|auth|mail|migrat|entit|data|schema|storage|upload|session|password|secret"; "i"))' "$WORK/files.json" >/dev/null ||
				jq -se 'any(.[]; any(.labels[]?; .name | test("security|data"; "i")))' "$WORK/pr.json" "$WORK/issue.json" >/dev/null; then
				comment "PO action: security/data PR #$PR at $SHA needs a later look by $model after fallback." || return 1
			fi
			rc=0; independent fallback "$model-unavailable" "$(cat "$WORK/unavailable.reason")" || rc=$?
			[ "$rc" != 7 ] || return 7
			[ "$rc" = 0 ] || { review_failed "$rc"; return 1; }
		fi
		rm -f "$DIR/$PR-$SHA.failure"
		reviews=$(flow_reviews) || return 1
	fi
	[ "$(gitea_api GET "$REPO/pulls/$PR" | jq -r .head.sha)" = "$SHA" ] || return 1
	if printf '%s' "$reviews" | jq -e 'any(.[]; .state == "APPROVED") and all(.[]; .state != "REQUEST_CHANGES")' >/dev/null; then
		[ ! -f "$DIR/$PR-$SHA.done" ] || return 0
		"$BASIC_ROOT/bin/pr-automerge.sh" "$PR" || return 1
	fi
	[ "$(printf '%s' "$reviews" | jq length)" -gt 0 ] || return 1
	if printf '%s' "$reviews" | jq -e 'all(.[]; .state != "REQUEST_CHANGES")' >/dev/null; then : >"$DIR/$PR-$SHA.done"; fi
)

once() (
	mkdir "$DIR/once.lock" 2>/dev/null || return 0
	WORK=$(mktemp -d "$DIR/work.XXXXXX")
	trap 'rm -rf "$WORK" "$DIR/once.lock"' EXIT
	trap 'exit 143' TERM INT
	model=codex; [ -n "${GITEA_TOKEN_CODEX:-}" ] || model=claude
	flow_bot "$model" || return 1
	gitea_list "$REPO/pulls?state=open" >"$WORK/pulls.json" || return 1
	result=0
	for pr in $(jq -r '.[].number' "$WORK/pulls.json"); do
		case "$pr" in '' | *[!0-9]*) return 1 ;; esac
		dispatch "$pr" || {
			if [ "$?" = 7 ]; then result=7
			else info "Review dispatch failed for PR #$pr; will retry unless guard flagged"; fi
		}
	done
	return "$result"
)

pid=$(cat "$DIR/daemon/pid" 2>/dev/null || true)
case "$pid" in '' | *[!0-9]*) pid='' ;; esac
case "${1:-}" in
once) once ;;
start)
	if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then info "Dispatcher running ($pid)"; exit 0; fi
	[ ! -d "$DIR/daemon" ] || die 'Stale dispatcher lock: verify no dispatcher runs, then remove .cache/review-dispatch/daemon'
	mkdir "$DIR/daemon"
	nohup "$SELF" _loop </dev/null >>"$DIR/dispatcher.log" 2>&1 &
	printf '%s\n' "$!" >"$DIR/daemon/pid"
	info "Dispatcher started ($!)" ;;
_loop)
	trap 'rm -rf "$DIR/daemon"' EXIT
	trap 'exit 143' TERM INT
	while :; do once || info 'Observer pass failed'; sleep 60 & wait "$!" || true; done ;;
stop)
	if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then kill "$pid"; info "Dispatcher stopping ($pid)"
	else info 'Dispatcher stopped'; fi ;;
status)
	if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then info "Dispatcher running ($pid)"; else info 'Dispatcher stopped'; fi ;;
*) die 'Usage: bin/review-dispatch.sh start|stop|status|once' ;;
esac
