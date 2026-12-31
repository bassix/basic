#!/bin/bash
# bin/security-audit.sh with a fake API (#1038): verdicts, SKIP without the project token, exit codes, no secret in output.
. "$(dirname "$0")/lib.sh"

unset GITEA_ADMIN_TOKEN GITEA_BOT_TOKEN GITEA_TOKEN_VAR GITEA_TOKEN_CLAUDE GITEA_TOKEN_CODEX GITEA_TOKEN_OLLAMA AUDIT_TOKEN_VAR AUDIT_DEPLOY_LABELS AUDIT_DEPLOY_NAME_RE AUDIT_REPOS AUDIT_ORGS AUDIT_RUNNER_REPO AUDIT_PROTECTED_REPO GITEA_OWNER GITEA_REPO ANON_CODE SIGNUP
umask 022
export SECURITY_AUDIT_LIB=1 GITEA_ENV_ONLY=1 BASIC_ROOT="$T_DIR/root"
mkdir -p "$BASIC_ROOT/.agents/codex" "$T_DIR/local"
printf '# c\nCI / A\nCI / B\nmain: CI / M\noptional: CI / O\n' >"$BASIC_ROOT/.agents/codex/ci-contexts.txt"
export AUDIT_CONTEXTS_FILE="$BASIC_ROOT/.agents/codex/ci-contexts.txt" AUDIT_REPOS="o/r" AUDIT_ORGS="org" AUDIT_RUNNER_REPO=o/r AUDIT_DEPLOY_LABELS=deploy-label \
	AUDIT_PROTECTED_REPO=o/r AUDIT_LOCAL_ROOT="$T_DIR/local" AUDIT_SECRET_SCAN="$T_DIR/scan.sh" AUDIT_SECRET_SCAN_FORCE=1 GITEA_URL=http://gitea.invalid
printf '#!/bin/bash\nexit 0\n' >"$T_DIR/scan.sh"
chmod +x "$T_DIR/scan.sh"
printf 'GITEA_TOKEN=user-canary-1\n' >"$T_DIR/local/.env"
chmod 600 "$T_DIR/local/.env"

# shellcheck source=../security-audit.sh
. "$T_ROOT/bin/security-audit.sh"

# Fake API: $FIX/<path with / as _>.json answers; a missing file is a failing call.
FIX="$T_DIR/fix"
api_user() { cat "$FIX/$(printf '%s' "$1" | tr '/' '_').json" 2>/dev/null; }
gitea_api() {
	[ "$1" = GET ] || return 1
	case "${GITEA_TOKEN_VAR:-}" in GITEA_BOT_TOKEN | GITEA_ADMIN_TOKEN) ;; *) return 1 ;; esac
	printf '%s\n' "$GITEA_TOKEN_VAR" >>"$T_DIR/project-token-vars"
	case "$2" in
	/repos/o/r/*) cat "$FIX/$(printf '%s' "$2" | tr '/' '_').json" 2>/dev/null ;;
	*) printf '%s\n' "$2" >>"$T_DIR/forbidden-api"; return 1 ;;
	esac
}
anon_code() { printf '%s' "${ANON_CODE:-404}"; }
anon_body() { printf '%s' "${SIGNUP:-Registration is disabled. Please contact your site administrator.}"; }
fx() { mkdir -p "$FIX"; printf '%s' "$2" >"$FIX/$(printf '%s' "$1" | tr '/' '_').json"; }

good() {
	rm -rf "$FIX"
	fx /user '{"login":"u"}'
	fx /repos/o/r '{"private":true}'
	fx /repos/o/r/actions/runners '{"runners":[{"id":7,"labels":[{"name":"deploy-label"}]},{"id":8,"labels":[{"name":"ubuntu-latest"}]}]}'
	fx /repos/o/r/actions/variables '[{"name":"DEPLOY_HOST","data":"value-canary-2"}]'
	fx /repos/o/r/actions/secrets '[{"name":"DEPLOY_SSH_PRIVATE_KEY"}]'
	fx /repos/o/r/keys '[{"title":"k","read_only":true}]'
	fx /repos/o/r/branch_protections/develop '{"enable_status_check":true,"required_approvals":1,"dismiss_stale_approvals":true,"status_check_contexts":["CI / A","CI / B"]}'
	fx /repos/o/r/branch_protections/main '{"enable_status_check":true,"status_check_contexts":["CI / A","CI / B","CI / M"]}'
}
audit() {
	N_PASS=0 N_FAIL=0 N_SKIP=0 RESULTS=''
	main "$@" >"$T_OUT" 2>"$T_ERR"
	T_RC=$?
}
export GITEA_TOKEN=user-canary-1 GITEA_BOT_TOKEN=project-canary-3

good
audit --json "$T_DIR/report.json"
assert_rc 0 'all controls pass: exit 0'
assert_not_contains "$T_OUT" 'FAIL ' 'no FAIL line expected'
assert_eq 0 "$(jq '.summary.fail' "$T_DIR/report.json")" 'JSON report: no failure'
assert_eq PASS "$(jq -r '.controls[] | select(.id=="runner-scope") | .status' "$T_DIR/report.json")" 'deploy runner scoped to the repository'
assert_eq PASS "$(jq -r '.controls[] | select(.id=="secrets-scope:repo:o/r") | .status' "$T_DIR/report.json")" 'repository deploy names inspected'
for id in runner-scope:instance secrets-scope:instance secrets-scope:org:org; do
	assert_eq 'SKIP:instance scope belongs to DevOps' "$(jq -r --arg id "$id" '.controls[] | select(.id==$id) | .status+":"+.detail' "$T_DIR/report.json")" 'broader scope is explicitly unverified'
done
assert_eq 600 "$(mode_of "$T_DIR/report.json")" 'report file is 0600'
assert_not_contains "$T_OUT" canary 'no token or variable value in the output'
assert_not_contains "$T_DIR/report.json" canary 'no token or variable value in the report'

# The human-operated audit may read the project credential from its own .env fixture.
printf 'GITEA_BOT_TOKEN=project-canary-env\n' >"$BASIC_ROOT/.env"
GITEA_BOT_TOKEN='' GITEA_ENV_ONLY=0 audit
assert_rc 0 'project token from .env enables repository checks'
assert_contains "$T_OUT" 'PASS  runner-scope ' 'the .env project token runs the repository runner check'
assert_not_contains "$T_OUT" canary 'the .env project token remains private'

expect_fail() { # <description> <id>
	audit
	assert_rc 1 "$1: exit 1"
	assert_contains "$T_OUT" "FAIL  $2" "$1: FAIL $2"
	assert_not_contains "$T_OUT" canary "$1: no value printed"
}
good
fx /repos/o/r '{"private":false}'
expect_fail 'public repository' repo-private:o/r
good
GITEA_TOKEN='' ANON_CODE=200 expect_fail 'public repository seen anonymously' repo-private:o/r
good
rm "$FIX/_user.json"
expect_fail 'rejected token is not a pass' repo-private:o/r
good
SIGNUP='<input name="user_name">' expect_fail 'open registration' registration-disabled
good
fx /repos/o/r/actions/runners '{"runners":[]}'
audit
assert_rc 0 'missing repository deploy runner leaves broader scope unverified'
assert_contains "$T_OUT" 'SKIP  runner-scope' 'a missing repository runner is not proof of instance scope'
good
rm "$FIX/_repos_o_r_actions_secrets.json"
expect_fail 'repository secrets unreadable' secrets-scope:repo:o/r
good
fx /repos/o/r/keys '[{"title":"w","read_only":false}]'
expect_fail 'writable deploy key' deploy-keys-readonly:o/r
good
fx /repos/o/r/branch_protections/develop '{"enable_status_check":true,"required_approvals":0,"dismiss_stale_approvals":false,"status_check_contexts":["CI / A"]}'
expect_fail 'weak develop protection' branch-protection:develop
good
fx /repos/o/r/branch_protections/main '{"enable_status_check":true,"status_check_contexts":["CI / A"]}'
expect_fail 'main misses a context' branch-protection:main
good
printf '#!/bin/bash\nexit 1\n' >"$T_DIR/scan.sh"
expect_fail 'secret scan finding' secret-scan
printf '#!/bin/bash\nexit 0\n' >"$T_DIR/scan.sh"
good
chmod 644 "$T_DIR/local/.env"
expect_fail 'readable .env' local-file-modes
chmod 600 "$T_DIR/local/.env"

# Without the project token the repository admin controls SKIP and the exit code stays 0.
good
GITEA_BOT_TOKEN='' GITEA_ADMIN_TOKEN='' audit
assert_rc 0 'no project token: exit 0'
for id in runner-scope secrets-scope deploy-keys-readonly branch-protection; do
	assert_contains "$T_OUT" "SKIP  $id" "no project token: SKIP $id"
done
assert_contains "$T_OUT" 'PASS  repo-private:o/r' 'no project token: ordinary checks still run'

# The old key is accepted for repository scope only; the new key wins, including from .env.
for source in environment file; do
  : >"$T_DIR/project-token-vars"
  if [ "$source" = file ]; then
    printf 'GITEA_ADMIN_TOKEN=legacy-canary-4\n' >"$BASIC_ROOT/.env"
    GITEA_BOT_TOKEN='' GITEA_ENV_ONLY=0 audit --json "$T_DIR/legacy-report.json"
  else
    GITEA_BOT_TOKEN='' GITEA_ADMIN_TOKEN=legacy-canary-4 audit --json "$T_DIR/legacy-report.json"
  fi
  assert_rc 0 "$source: legacy key enables repository controls"
  assert_contains "$T_OUT" 'PASS  runner-scope ' "$source: legacy key runs the repository check"
  assert_contains "$T_ERR" 'rename it to GITEA_BOT_TOKEN' "$source: legacy warning names the new key"
  assert_contains "$T_DIR/project-token-vars" GITEA_ADMIN_TOKEN "$source: calls select the legacy key"
  for output in "$T_OUT" "$T_ERR" "$T_DIR/legacy-report.json"; do
    assert_not_contains "$output" canary "$source: legacy value stays private"
  done
done
printf 'GITEA_BOT_TOKEN=project-canary-env\n' >"$BASIC_ROOT/.env"
: >"$T_DIR/project-token-vars"
GITEA_BOT_TOKEN='' GITEA_ADMIN_TOKEN=legacy-canary-4 GITEA_ENV_ONLY=0 audit
assert_rc 0 'new key in .env takes priority over an exported legacy key'
assert_not_contains "$T_ERR" deprecated 'preferred project key emits no legacy warning'
assert_not_contains "$T_DIR/project-token-vars" GITEA_ADMIN_TOKEN 'project calls use only the preferred key'
# A failing project call with the token present is a FAIL, not a silent pass.
good
rm "$FIX/_repos_o_r_actions_runners.json"
audit
assert_rc 1 'unreadable runner list: exit 1'
good
fx /repos/o/r/actions/runners '{}'
expect_fail 'malformed runner list' runner-scope
good
fx /repos/o/r/actions/variables '{}'
expect_fail 'malformed repository variables' secrets-scope:repo:o/r

# Skips and verdicts that need a special setup.
good
GITEA_TOKEN='' audit
assert_contains "$T_OUT" 'SKIP  repo-private:o/r' 'no token: SKIP, not PASS'
good
rm "$FIX/_repos_o_r.json"
audit
assert_contains "$T_OUT" 'PASS  repo-private:o/r' 'valid token, repository not visible: not public'
good
SIGNUP='something else' audit
assert_contains "$T_OUT" 'SKIP  registration-disabled' 'unrecognised sign-up page: SKIP'
good
fx /repos/o/r/actions/runners '{"runners":[{"id":8,"labels":[{"name":"ubuntu-latest"}]}]}'
audit
assert_contains "$T_OUT" 'SKIP  runner-scope' 'no deploy runner registered: SKIP'
good
audit
assert_contains "$T_OUT" 'SKIP  secrets-scope:instance' 'instance scope always stays SKIP'
assert_contains "$T_OUT" 'instance scope belongs to DevOps' 'instance SKIP says why'
good
fx /admin/actions/variables '[{"name":"DEPLOY_HOST"}]'
fx /admin/actions/secrets '[]'
fx /orgs/org/actions/variables '[{"name":"DEPLOY_HOST"}]'
fx /orgs/org/actions/secrets '[]'
GITEA_ADMIN_TOKEN=legacy-canary-4 audit
assert_rc 0 'a legacy instance credential does not activate instance checks'
assert_contains "$T_OUT" 'SKIP  secrets-scope:instance' 'instance deploy variables remain a DevOps check'
assert_contains "$T_OUT" 'SKIP  secrets-scope:org:org' 'organisation deploy variables remain a DevOps check'
good
rm "$FIX/_repos_o_r_actions_variables.json"
expect_fail 'repository variables unreadable' secrets-scope:repo:o/r
good
rm "$FIX/_repos_o_r_branch_protections_develop.json"
expect_fail 'develop not protected' branch-protection:develop
good
AUDIT_LOCAL_ROOT="$T_DIR/empty" audit
assert_contains "$T_OUT" 'SKIP  local-file-modes' 'no local secret file: SKIP'
good
AUDIT_SECRET_SCAN="$T_DIR/none" audit
assert_contains "$T_OUT" 'SKIP  secret-scan' 'no scan script: SKIP'

# Targets come from the checkout, the environment and the private file, never from literals in the script.
(
	cd "$T_DIR" && git init -q own && git -C own remote add origin ssh://git@example.invalid:2222/acme-org/acme-shop.git
	BASIC_ROOT="$T_DIR/own"
	assert_eq acme-org/acme-shop "$(own_repo)" 'own repository from the origin remote'
	export GITEA_OWNER=ex-owner GITEA_REPO=ex-repo
	assert_eq ex-owner/ex-repo "$(own_repo)" 'own repository from GITEA_OWNER and GITEA_REPO'
	unset AUDIT_ORGS AUDIT_REPOS
	printf 'AUDIT_ORGS=example-org\nAUDIT_REPOS="example-org/acme-shop acme-org/other"\n' >"$T_DIR/own/.security-audit.local"
	main_root() { printf '%s' "$T_DIR/own"; }
	assert_eq example-org "$(audit_setting AUDIT_ORGS)" 'private file supplies a setting'
	assert_eq "example-org/acme-shop acme-org/other" "$(audit_setting AUDIT_REPOS)" 'private file strips quotes'
	export AUDIT_ORGS=from-env
	assert_eq from-env "$(audit_setting AUDIT_ORGS)" 'environment beats the private file'
)

(main --bogus) >/dev/null 2>&1
assert_eq 2 "$?" 'unknown option: exit 2'
assert_eq 0 "$(count_files "$T_DIR" forbidden-api)" 'no instance, organisation or foreign repository API call'

[ "$T_FAILED" -eq 0 ] || exit 1
printf '%s: %d passed\n' "$T_NAME" "$T_PASSED"
