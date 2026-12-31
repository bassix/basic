#!/bin/bash
# Test for bin/gitea-bootstrap.sh (R-10-14, AK-10-08) against the curl stub: labels and milestones idempotent,
# repo settings written only with --apply, branch protection only with all conditions (H3).
. "$(dirname "$0")/lib.sh"

BS="$T_ROOT/bin/gitea-bootstrap.sh"
ROOT="$T_DIR/root"
mkdir -p "$ROOT"
printf 'GITEA_TOKEN=read-token-aaa\nGITEA_TOKEN_CODEX=codex-token-bbb\n' >"$ROOT/.env"
unset GITEA_TOKEN GITEA_TOKEN_CODEX GITEA_TOKEN_CLAUDE GITEA_TOKEN_OLLAMA GITEA_TOKEN_VAR GITEA_ADMIN_TOKEN GITEA_BOT_TOKEN \
	APPROVAL_WHITELIST STATUS_CHECK_CONTEXTS BOOTSTRAP_TTY AI_ISSUE
export GITEA_URL=http://gitea.test GITEA_OWNER=bassix GITEA_REPO=basic BASIC_ROOT="$ROOT"
export GITEA_TOKEN=read-token-aaa GITEA_TOKEN_CODEX=codex-token-bbb

LABEL_NAMES='step:foundation step:design step:features step:starter type:bug type:decision type:flaky type:lesson'
MILESTONE_NAMES='v0.1.0 v0.2.0 v0.3.0 v0.4.0 v0.5.0 v1.0.0'
STAGE1_PATTERNS='plan/**;ai-log/**;docs/**;README.md;AGENTS.md;CLAUDE.md;.agents/**;.claude/**;.codex/**;.env.dist;LICENSE;CHANGELOG.md;UPGRADING.md'
STAGE2_PATTERNS='ai-log/**;docs/retro/**;docs/qa/results/**;docs/audit/**;README.md;CHANGELOG.md'
ISSUE_OPEN='{"number":7,"state":"open","labels":[{"name":"type:decision"}]}'
ISSUE_NO_LABEL='{"number":7,"state":"closed","labels":[{"name":"step:foundation"}]}'
ISSUE_OK='{"number":7,"state":"closed","labels":[{"name":"type:decision"}]}'

# names_json <key> <name-to-skip> <names…> prints a Gitea list [{<key>: name}].
names_json() {
	local key=$1 skip=$2
	shift 2
	printf '%s\n' "$@" | jq -R -s -c --arg k "$key" --arg skip "$skip" \
		'split("\n") | map(select(length > 0 and . != $skip)) | map({($k): ., id: 1})'
}

repo_json() {
	jq -n -c --argjson merge "$1" '{allow_merge_commits: $merge, allow_rebase: false, allow_rebase_explicit: false,
		allow_squash_merge: true, allow_fast_forward_only_merge: false, allow_manual_merge: false,
		default_merge_style: "squash", default_delete_branch_after_merge: true, allow_rebase_update: true, has_actions: true}'
}

# protection_json <stage>
protection_json() {
	if [ "$1" = 2 ]; then
		jq -n -c --arg p "$STAGE2_PATTERNS" '{enable_push: true, enable_push_whitelist: true,
			push_whitelist_usernames: ["bassix"], push_whitelist_teams: [], push_whitelist_deploy_keys: false, unprotected_file_patterns: $p,
			block_on_outdated_branch: true, block_on_rejected_reviews: true, block_admin_merge_override: false,
			required_approvals: 1, enable_status_check: true, status_check_contexts: ["ci / a (pull_request)", "ci / b (pull_request)"],
			enable_approvals_whitelist: true, approvals_whitelist_username: ["codex-bot", "claude-bot", "bassix"], dismiss_stale_approvals: true}'
	else
		jq -n -c --arg p "$STAGE1_PATTERNS" '{enable_push: true, enable_push_whitelist: true,
			push_whitelist_usernames: ["bassix"], push_whitelist_teams: [], push_whitelist_deploy_keys: false, unprotected_file_patterns: $p,
			block_on_outdated_branch: true, block_on_rejected_reviews: true, block_admin_merge_override: false,
			required_approvals: 1, enable_status_check: false, status_check_contexts: null,
			enable_approvals_whitelist: true, approvals_whitelist_username: ["codex-bot", "claude-bot", "bassix"], dismiss_stale_approvals: true}'
	fi
}

# stub_init sets up an empty stub API; stub_labels_full, stub_milestones, stub_repo and stub_protection add the read routes.
stub_init() {
	rm -rf "$T_DIR/api"
	stub_api_init
}

stub_labels_full() {
	stub_route GET '^/api/v1/repos/bassix/basic/labels\?limit=50$' 200 "$(names_json name '' $LABEL_NAMES)"
}

stub_milestones() {
	stub_route GET '^/api/v1/repos/bassix/basic/milestones\?state=all&limit=50$' 200 "$(names_json title '' $MILESTONE_NAMES)"
}

# stub_repo <json…>: successive responses to GET of the repository
stub_repo() {
	stub_route_seq GET '^/api/v1/repos/bassix/basic$' 200 "$@"
}

# stub_protection <json…>: successive responses to GET of the branch protection
stub_protection() {
	stub_route_seq GET '^/api/v1/repos/bassix/basic/branch_protections/main$' 200 "$@"
	local json
	local develop=()
	for json in "$@"; do develop+=("$(printf '%s' "$json" | jq -c '.block_on_outdated_branch=false')"); done
	stub_route_seq GET '^/api/v1/repos/bassix/basic/branch_protections/develop$' 200 "${develop[@]}"
	stub_route PATCH '^/api/v1/repos/bassix/basic/branch_protections/develop$' 200 '{}'
}

# stub_base <repo-json> <protection-json…>: all read routes with complete labels and milestones
stub_base() {
	local repo=$1
	shift
	stub_init
	stub_labels_full
	stub_milestones
	stub_repo "$repo"
	stub_protection "$@"
}

stub_issue() {
	stub_route GET '^/api/v1/repos/bassix/basic/issues/7$' 200 "$1"
}

patch_count() {
	requests_matching '^PATCH '
}

# body_of <regex> prints the request body of the first matching request.
body_of() {
	local n
	n=$(grep -n -E -- "$1" "$STUB_API_DIR/requests.log" | head -n 1 | cut -d: -f1)
	cat "$STUB_API_DIR/bodies/$n.json" 2>/dev/null
}

echo "== Labels and milestones"
stub_init
# the first read of the label list does not know type:flaky, the second (read back) does
stub_route_seq GET '^/api/v1/repos/bassix/basic/labels\?limit=50$' 200 \
	"$(names_json name type:flaky $LABEL_NAMES)" "$(names_json name '' $LABEL_NAMES)"
stub_route POST '^/api/v1/repos/bassix/basic/labels$' 201 '{"id":99,"name":"type:flaky"}'
stub_milestones
stub_repo "$(repo_json true)"
stub_protection "$(protection_json 1)"
run /bin/bash "$BS"
assert_rc 0 "first run ends with 0"
assert_contains "$T_OUT" 'created type:flaky' "missing label type:flaky created and reported"
assert_contains "$T_OUT" 'present step:foundation' "existing label reported"
for m in $MILESTONE_NAMES; do
	assert_contains "$T_OUT" "present $m" "milestone $m present"
done
assert_eq 1 "$(requests_matching '^POST /api/v1/repos/bassix/basic/labels$')" "exactly one label created via POST"
assert_eq 0 "$(requests_matching '^POST /api/v1/repos/bassix/basic/milestones')" "no milestone created"
assert_eq 0 "$(patch_count)" "no PATCH without --apply"
assert_eq type:flaky "$(body_of '^POST .*/labels$' | jq -r .name)" "POST body names the label"
assert_eq '#f9d0c4' "$(body_of '^POST .*/labels$' | jq -r .color)" "POST body carries the color"
assert_contains "$T_OUT" 'NOTE allow_forks: cannot be checked via the repo API (site or organization setting)' \
	"allow_forks as a note instead of an invented check"
assert_contains "$T_OUT" 'Summary: 0 deviation(s), 1 note(s)' "summary without deviations"
assert_not_contains "$STUB_API_DIR/argv.log" 'read-token-aaa' "token is not in the curl arguments"

echo "== Second run creates nothing"
stub_base "$(repo_json true)" "$(protection_json 1)"
run /bin/bash "$BS"
assert_rc 0 "second run ends with 0"
assert_eq 0 "$(requests_matching '^POST ')" "second run creates nothing"
assert_not_contains "$T_OUT" 'created' "second run reports nothing as created"
assert_contains "$T_OUT" 'present type:flaky' "type:flaky now present"

echo "== Repo settings"
stub_base "$(repo_json false)" "$(protection_json 1)"
run /bin/bash "$BS"
assert_rc 1 "deviation leads to exit 1"
assert_contains "$T_OUT" 'DEVIATION allow_merge_commits: is false, should be true' "deviation reported"
assert_contains "$T_OUT" 'ok allow_squash_merge=true' "matching setting reported"
assert_eq 0 "$(patch_count)" "nothing is written without --apply"
assert_contains "$T_OUT" 'Summary: 1 deviation(s)' "summary counts the deviation"

stub_init
stub_labels_full
stub_milestones
stub_repo "$(repo_json false)" "$(repo_json true)"
stub_route PATCH '^/api/v1/repos/bassix/basic$' 200 "$(repo_json true)"
stub_protection "$(protection_json 1)"
run /bin/bash "$BS" --apply
assert_rc 0 "--apply sets and reads back, exit 0"
assert_eq 1 "$(patch_count)" "--apply writes exactly once"
assert_eq '{"allow_merge_commits":true}' "$(body_of '^PATCH ' | jq -c .)" "PATCH contains only the deviating setting"
assert_contains "$T_OUT" 'set allow_merge_commits=true' "set value reported"

echo "== Target stage of the branch protection"
stub_base "$(repo_json true)" "$(protection_json 1)"
mkdir -p "$ROOT/.gitea/workflows"
: >"$ROOT/.gitea/workflows/ci.yml"
run /bin/bash "$BS"
assert_rc 1 "with ci.yml stage 2 applies, stage 1 protection deviates"
assert_contains "$T_OUT" 'target stage 2' "target stage 2 detected"
assert_contains "$T_OUT" 'ok required_approvals' "one approval required in both stages"
assert_contains "$T_OUT" 'DEVIATION status_check_contexts_nonempty' "context list of stage 2 checked"
assert_contains "$T_OUT" 'DEVIATION unprotected_file_patterns' "journal paths of stage 2 checked"
stub_base "$(repo_json true)" "$(protection_json 1)"
run /bin/bash "$BS" --stage 1
assert_rc 0 "--stage 1 overrides ci.yml"
rm -rf "$ROOT/.gitea"
stub_base "$(repo_json true)" "$(protection_json 2)"
run /bin/bash "$BS" --stage 2
assert_rc 0 "stage 2 protection matches the target"
assert_eq 0 "$(patch_count)" "reading never writes the branch protection"

echo "== Writing branch protection: abort cases"
no_patch() {
	assert_eq 0 "$(patch_count)" "$1: no PATCH request"
}

stub_base "$(repo_json true)" "$(protection_json 1)"
stub_issue "$ISSUE_OK"
run /bin/bash "$BS" --protection 2 --decision 7
assert_rc 1 "abort without a repository admin token"
assert_contains "$T_ERR" 'GITEA_BOT_TOKEN or GITEA_ADMIN_TOKEN must be set in the environment' "message: repository admin token missing"
no_patch "without a repository admin token"

# A local project token must not silently authorize protection writes; the operator exports it explicitly.
printf 'GITEA_BOT_TOKEN=project-token-yyy\n' >>"$ROOT/.env"
run /bin/bash "$BS" --protection 2 --decision 7
assert_rc 1 "a project token in .env alone does not authorize protection"
no_patch "project token only in .env"

for token_var in GITEA_TOKEN GITEA_TOKEN_CODEX GITEA_TOKEN_CLAUDE GITEA_TOKEN_REVIEW; do
	run env "$token_var=reused-canary" GITEA_BOT_TOKEN=reused-canary GITEA_ADMIN_TOKEN=admin-token-zzz \
		/bin/bash "$BS" --protection 2 --decision 7
	assert_rc 1 "project token equal to $token_var: abort even with a separate legacy token"
	assert_contains "$T_ERR" 'GITEA_BOT_TOKEN matches a value of the GITEA_TOKEN* keys' "project token reuse names the key group"
	assert_not_contains "$T_ERR" reused-canary "reused project token absent from stderr"
	assert_not_contains "$T_OUT" reused-canary "reused project token absent from stdout"
	no_patch "project token equal to $token_var"
done

stub_base "$(repo_json true)" "$(protection_json 1)"
stub_issue "$ISSUE_OK"
run env GITEA_ADMIN_TOKEN=read-token-aaa /bin/bash "$BS" --protection 2 --decision 7
assert_rc 1 "admin token equal to GITEA_TOKEN from environment: abort"
assert_contains "$T_ERR" 'matches a value of the GITEA_TOKEN* keys' "message: admin token reused"
assert_not_contains "$T_ERR" 'read-token-aaa' "token value not in stderr"
assert_not_contains "$T_OUT" 'read-token-aaa' "token value not in stdout"
no_patch "admin token equal to GITEA_TOKEN"

stub_base "$(repo_json true)" "$(protection_json 1)"
stub_issue "$ISSUE_OK"
run env GITEA_TOKEN_CODEX=env-codex-ccc GITEA_ADMIN_TOKEN=env-codex-ccc /bin/bash "$BS" --protection 2 --decision 7
assert_rc 1 "admin token equal to a GITEA_TOKEN* from the environment: abort"
assert_contains "$T_ERR" 'GITEA_TOKEN*' "message names the key group"
no_patch "admin token equal to environment value"

stub_base "$(repo_json true)" "$(protection_json 1)"
stub_issue "$ISSUE_OPEN"
run env GITEA_ADMIN_TOKEN=admin-token-zzz /bin/bash "$BS" --protection 2 --decision 7
assert_rc 1 "open decision issue: abort"
assert_contains "$T_ERR" 'Decision issue #7 is still open' "message: issue open"
no_patch "open decision issue"

stub_base "$(repo_json true)" "$(protection_json 1)"
stub_issue "$ISSUE_NO_LABEL"
run env GITEA_ADMIN_TOKEN=admin-token-zzz /bin/bash "$BS" --protection 2 --decision 7
assert_rc 1 "issue without label type:decision: abort"
assert_contains "$T_ERR" 'does not carry the label type:decision' "message: label missing"
no_patch "issue without label"

run /bin/bash "$BS" --protection 2
assert_rc 1 "--protection without --decision: abort"
assert_contains "$T_ERR" '--protection needs --decision' "message: decision missing"

printf 'some wrong text\n' >"$T_DIR/tty-wrong"
stub_base "$(repo_json true)" "$(protection_json 1)"
stub_issue "$ISSUE_OK"
run env GITEA_ADMIN_TOKEN=admin-token-zzz BOOTSTRAP_TTY="$T_DIR/tty-wrong" STATUS_CHECK_CONTEXTS='ci / a (pull_request);ci / b (pull_request)' \
	/bin/bash "$BS" --protection 2 --decision 7
assert_rc 1 "wrong confirmation: abort"
assert_contains "$T_ERR" 'Confirmation missing or wrong' "message: confirmation missing"
no_patch "wrong confirmation"

stub_base "$(repo_json true)" "$(protection_json 1)"
stub_issue "$ISSUE_OK"
run env GITEA_ADMIN_TOKEN=admin-token-zzz BOOTSTRAP_TTY="$T_DIR/no-terminal" STATUS_CHECK_CONTEXTS='ci / a (pull_request)' \
	/bin/bash "$BS" --protection 2 --decision 7
assert_rc 1 "unreadable terminal: abort"
no_patch "unreadable terminal"

stub_base "$(repo_json true)" "$(protection_json 1)"
stub_issue "$ISSUE_OK"
printf 'Set stage 2\n' >"$T_DIR/tty-ok"
run env GITEA_ADMIN_TOKEN=admin-token-zzz BOOTSTRAP_TTY="$T_DIR/tty-ok" /bin/bash "$BS" --protection 2 --decision 7
assert_rc 1 "stage 2 without status check contexts: abort"
assert_contains "$T_ERR" 'rename it to GITEA_BOT_TOKEN' 'legacy fallback warns with the new key'
assert_not_contains "$T_ERR" admin-token-zzz 'legacy warning never prints the credential'
assert_contains "$T_ERR" 'STATUS_CHECK_CONTEXTS' "message names STATUS_CHECK_CONTEXTS"
no_patch "stage 2 without contexts"

echo "== Writing branch protection: success"
# The local curl wrapper verifies the selected credential without logging its value.
mkdir -p "$T_DIR/auth-bin"
cat >"$T_DIR/auth-bin/curl" <<'SH'
#!/bin/bash
header='' previous='' protection=0
for arg in "$@"; do
	[ "$previous" != -H ] || case "$arg" in @*) header=${arg#@} ;; esac
	case "$arg" in */branch_protections/*) protection=1 ;; esac
	previous=$arg
done
if [ "$protection" = 1 ]; then
	expected_var=${EXPECTED_PROTECTION_TOKEN_VAR:-GITEA_BOT_TOKEN}
	[ "$(cat "$header")" = "Authorization: token ${!expected_var}" ] || exit 22
fi
exec "$T_ROOT/bin/tests/stubs/curl" "$@"
SH
chmod +x "$T_DIR/auth-bin/curl"
stub_base "$(repo_json true)" "$(protection_json 1)" "$(protection_json 2)"
stub_issue "$ISSUE_OK"
stub_route PATCH '^/api/v1/repos/bassix/basic/branch_protections/main$' 200 "$(protection_json 2)"
run env PATH="$T_DIR/auth-bin:$PATH" GITEA_BOT_TOKEN=project-token-yyy GITEA_ADMIN_TOKEN=admin-token-zzz BOOTSTRAP_TTY="$T_DIR/tty-ok" STATUS_CHECK_CONTEXTS='ci / a (pull_request);ci / b (pull_request)' \
	/bin/bash "$BS" --protection 2 --decision 7
assert_rc 0 "stage 2 with all conditions: exit 0"
assert_not_contains "$T_ERR" deprecated 'project key takes priority without a legacy warning'
assert_eq 1 "$(requests_matching '^PATCH /api/v1/repos/bassix/basic/branch_protections/main$')" "exactly one PATCH on the branch protection"
assert_eq 1 "$(body_of '^PATCH ' | jq -r .required_approvals)" "PATCH sets required_approvals 1"
assert_eq true "$(body_of '^PATCH ' | jq -r .enable_status_check)" "PATCH enables status checks"
assert_eq 2 "$(body_of '^PATCH ' | jq -r '.status_check_contexts | length')" "PATCH carries both contexts"
assert_eq '["bassix","claude-bot","codex-bot"]' "$(body_of '^PATCH ' | jq -c '.approvals_whitelist_username | sort')" "approval whitelist: codex-bot, claude-bot and bassix"
assert_eq "$STAGE2_PATTERNS" "$(body_of '^PATCH ' | jq -r .unprotected_file_patterns)" "PATCH carries the journal paths of stage 2"
assert_contains "$T_OUT" 'set Branch protection main stage 2' "success reported"
assert_not_contains "$STUB_API_DIR/argv.log" 'admin-token-zzz' "admin token is not in the curl arguments"
assert_not_contains "$T_OUT" 'admin-token-zzz' "admin token not in stdout"
assert_not_contains "$T_ERR" 'admin-token-zzz' "admin token not in stderr"
assert_not_contains "$STUB_API_DIR/argv.log" 'project-token-yyy' "project token is not in the curl arguments"
assert_not_contains "$T_OUT" 'project-token-yyy' "project token not in stdout"
assert_not_contains "$T_ERR" 'project-token-yyy' "project token not in stderr"

echo "== Writing branch protection: the documented grouped context names"
# docs/ci.md lists the contexts a PR to develop produces (Audit and the best-effort report are not required); names carry a
# middle dot and fractions (Frontend · Tests, Backend · Tests (sqlite)); E2E admin, site, layout and Visual are main-only (#1056).
DOC_CONTEXTS=$(grep -m1 'A PR to `develop` produces' "$(cd "$(dirname "$0")/../.." && pwd)/docs/ci.md" | grep -o '`CI / [^`]*`' | tr -d '`' | grep -vE ' Audit | E2E report ' | paste -sd ';' -)
assert_eq 9 "$(printf '%s' "$DOC_CONTEXTS" | tr ';' '\n' | grep -c .)" "docs/ci.md names nine develop contexts"
stub_base "$(repo_json true)" "$(protection_json 1)" "$(protection_json 2)"
stub_issue "$ISSUE_OK"
stub_route PATCH '^/api/v1/repos/bassix/basic/branch_protections/main$' 200 "$(protection_json 2)"
run env PATH="$T_DIR/auth-bin:$PATH" EXPECTED_PROTECTION_TOKEN_VAR=GITEA_ADMIN_TOKEN GITEA_ADMIN_TOKEN=admin-token-zzz BOOTSTRAP_TTY="$T_DIR/tty-ok" STATUS_CHECK_CONTEXTS="$DOC_CONTEXTS" \
	/bin/bash "$BS" --protection 2 --decision 7
assert_rc 0 "stage 2 with the documented contexts: exit 0"
assert_eq 9 "$(body_of '^PATCH ' | jq -r '.status_check_contexts | length')" "PATCH carries the nine documented contexts"
assert_eq 1 "$(body_of '^PATCH ' | jq '[.status_check_contexts[] | select(. == "CI / Backend · Quality (pull_request)")] | length')" "a grouped name passes unchanged"
for main_only in 'Frontend · E2E admin' 'Frontend · E2E site' 'Frontend · E2E layout' 'Frontend · Visual'; do
	assert_not_contains <(body_of '^PATCH ') "$main_only" "$main_only is not part of the develop list"
done
assert_not_contains <(body_of '^PATCH ') 'Frontend · E2E report' "best-effort report is never required"
assert_eq 1 "$(body_of '^PATCH ' | jq '[.status_check_contexts[] | select(. == "CI / Frontend · Tests (pull_request)")] | length')" "the aggregate keeps the protected Frontend Tests context"
for optional in 'Frontend · Tests 1/4' 'Frontend · Test tools' 'Frontend · Test builds' 'Tooling · Tests 1/10'; do
	assert_not_contains <(body_of '^PATCH ') "$optional" "$optional is covered by the required aggregate"
done

stub_base "$(repo_json true)" "$(protection_json 1)"
stub_issue "$ISSUE_OK"
run env GITEA_ADMIN_TOKEN=admin-token-zzz BOOTSTRAP_TTY="$T_DIR/tty-ok" STATUS_CHECK_CONTEXTS='CI / Backend · Quality $(id) (pull_request)' \
	/bin/bash "$BS" --protection 2 --decision 7
assert_rc 1 "a context with shell metacharacters: abort"
no_patch "context with shell metacharacters"


echo "== Both branches: deviations, preservation, read-back and idempotence"
legacy=$(protection_json 2 | jq -c '.enable_push=false | .block_admin_merge_override=true | .push_whitelist_usernames=["intruder"] | .push_whitelist_deploy_keys=true | .required_approvals=0 | .dismiss_stale_approvals=false | .block_on_rejected_reviews=false')
stub_base "$(repo_json true)" "$legacy" "$(protection_json 2)"
stub_issue "$ISSUE_OK"
stub_route PATCH '^/api/v1/repos/bassix/basic/branch_protections/main$' 200 '{}'
run env GITEA_ADMIN_TOKEN=admin-token-zzz BOOTSTRAP_TTY="$T_DIR/tty-ok" /bin/bash "$BS" --protection 2 --decision 7
assert_rc 0 "existing contexts retained and both protections repaired"
assert_eq 2 "$(patch_count)" "one PATCH per deviating branch"
for branch in develop main; do
	body=$(body_of "^PATCH .*/branch_protections/$branch$")
	assert_eq true "$(printf '%s' "$body" | jq '.enable_push == true and .enable_push_whitelist == true and .push_whitelist_usernames == ["bassix"] and .push_whitelist_teams == [] and .push_whitelist_deploy_keys == false')" "$branch permits pushes only by bassix"
	assert_eq true "$(printf '%s' "$body" | jq '.required_approvals == 1 and .enable_approvals_whitelist and .dismiss_stale_approvals and .block_on_rejected_reviews and (.block_admin_merge_override == false)')" "$branch review gates and human override"
	outdated=false; [ "$branch" != main ] || outdated=true
	assert_eq "$outdated" "$(printf '%s' "$body" | jq .block_on_outdated_branch)" "$branch outdated policy"
	assert_eq 2 "$(printf '%s' "$body" | jq '.status_check_contexts | length')" "$branch keeps existing status contexts"
	assert_eq false "$(printf '%s' "$body" | jq 'has("merge_whitelist_usernames") or has("enable_merge_whitelist")')" "$branch merge whitelist untouched"
	assert_eq 2 "$(requests_matching "^GET .*/branch_protections/$branch$")" "$branch read back after PATCH"
done
stub_base "$(repo_json true)" "$(protection_json 2)"
stub_issue "$ISSUE_OK"
run env GITEA_ADMIN_TOKEN=admin-token-zzz /bin/bash "$BS" --protection 2 --decision 7
assert_rc 0 "matching protection needs no terminal confirmation"
no_patch "both protections already match"

stub_base "$(repo_json true)" "$legacy"
stub_issue "$ISSUE_OK"
stub_route PATCH '^/api/v1/repos/bassix/basic/branch_protections/main$' 200 '{}'
run env GITEA_ADMIN_TOKEN=admin-token-zzz BOOTSTRAP_TTY="$T_DIR/tty-ok" /bin/bash "$BS" --protection 2 --decision 7
assert_rc 1 "unsuccessful read-back stays a deviation"
assert_contains "$T_OUT" 'DEVIATION block_admin_merge_override' "read-back reports failed update"

run env -u GITEA_TOKEN /bin/bash "$BS"
assert_rc 1 "token from fixture .env is never used"
assert_contains "$T_ERR" 'GITEA_TOKEN is empty in the environment' "environment-only requirement explained"

finish
