#!/bin/bash
# Fresh fake model; Claude emits text, Codex mimics the formal-review wrapper.
set -euo pipefail
model=codex
case "$0" in */claude) model=claude ;; esac
printf '%s %s\n' "$model" "${AI_REVIEW_FALLBACK_FROM:-}" >>"$BASIC_ROOT/model.calls"
if [ "$model" = claude ]; then
	[ -z "${GITEA_TOKEN:-}${GITEA_TOKEN_CODEX:-}" ] || exit 1
	cat >"$BASIC_ROOT/claude.prompt"
	[ "${FAKE_CLAUDE_FAIL:-0}" = 0 ] || exit "$FAKE_CLAUDE_FAIL"
	[ "${FAKE_CLAUDE_WEEKLY:-0}" = 0 ] || { printf "You've hit your weekly limit · resets Nov 10, 8am\n"; exit 0; }
	[ "${FAKE_CLAUDE_REFUSE:-0}" = 0 ] || { printf 'API refusal: usage limit\n'; exit 0; }
	[ "${FAKE_CLAUDE_HANG:-0}" = 0 ] || { printf '%s\n' "$$" >"$BASIC_ROOT/claude.pid"; sleep 30; }
	if [ "${FAKE_CLAUDE_MALFORMED:-0}" = 1 ]; then printf 'APPROVED\n'; exit 0; fi
	if [ "${FAKE_CLAUDE_MALFORMED:-0}" = 2 ]; then printf 'Summary: APPROVED\nBlocker IDs: none\n'; exit 0; fi
	if [ "${FAKE_CLAUDE_MALFORMED:-0}" = 3 ]; then printf 'Unable to review\n'; exit 0; fi
	if [ "${FAKE_CLAUDE_MALFORMED:-0}" = 4 ]; then printf 'APPROVED\nBlocker IDs: none\nBlocker IDs: x@a\n'; exit 0; fi
	printf '%s\n\nBlocker IDs: %s\n' "${FAKE_VERDICT:-APPROVED}" "${FAKE_BLOCKERS:-none}"
	printf '%s\n' "${FAKE_CLAUDE_NOTE:-}"
else
	[ "${FAKE_CODEX_GUARD:-0}" = 0 ] || { printf 'usage limit (guard must win)\n'; exit 5; }
	[ "${FAKE_CODEX_UNAVAILABLE:-0}" = 0 ] || exit 6
	[ "${FAKE_CODEX_MARKER:-0}" = 0 ] || { printf 'usage limit\n'; exit 1; }
	[ "${FAKE_CODEX_FAIL:-0}" = 0 ] || exit 1
	sha=$(jq -r .head.sha "$BASIC_ROOT/pr.json")
	note="fallback reviewer: codex because ${AI_REVIEW_FALLBACK_FROM:-} unavailable"
	jq -n --arg s "$sha" --arg b "$note" --arg v "${FAKE_VERDICT:-APPROVED}" '{event:$v,commit_id:$s,body:$b}' >"$BASIC_ROOT/codex-review.json"
	"$BASIC_ROOT/api" POST /repos/test/basic/pulls/5/reviews "$BASIC_ROOT/codex-review.json"
	[ "${FAKE_VERDICT:-APPROVED}" = APPROVED ] || exit 3
fi
