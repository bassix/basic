#!/bin/bash
# Read-only security self-check of Gitea, runners and secrets (#1038, epic #1039). Prints one PASS, FAIL or SKIP line per
# control, never a secret value (only names, ids, counts and booleans leave the API responses), and changes nothing.
# Usage: bin/security-audit.sh [--json <file>]      (docs/security-audit.md)
# Exit code: 0 when every control passes or is skipped, 1 on any FAIL, 2 on a usage error.
# Tokens: GITEA_TOKEN_VAR (default GITEA_TOKEN) for ordinary checks; GITEA_BOT_TOKEN (basic-bot, repository admin)
# for repository settings, runners and variables (environment or .env). For one release GITEA_ADMIN_TOKEN is a
# fallback with a warning; the project key wins. Without either token those controls report SKIP.
# Instance scope belongs to DevOps. Targets default to the own repository; more come from the environment or the
# ignored file .security-audit.local. Settings: AUDIT_REPOS, AUDIT_ORGS, AUDIT_RUNNER_REPO,
# AUDIT_DEPLOY_LABELS, AUDIT_PROTECTED_REPO, AUDIT_CONTEXTS_FILE, AUDIT_SECRET_SCAN, AUDIT_LOCAL_ROOT.
set -u
. "$(dirname "${BASH_SOURCE[0]}")/lib/common.sh"

# own_repo prints owner/repo of this checkout: GITEA_OWNER and GITEA_REPO (environment or .env), else the origin remote.
own_repo() {
	local owner repo url
	owner=$(env_value GITEA_OWNER)
	repo=$(env_value GITEA_REPO)
	if [ -z "$owner" ] || [ -z "$repo" ]; then
		url=$(git -C "$BASIC_ROOT" remote get-url origin 2>/dev/null || true)
		url=${url%.git}
		repo=${url##*/}
		url=${url%/*}
		owner=${url##*[/:]}
	fi
	[ -n "$owner" ] && [ -n "$repo" ] && printf '%s/%s' "$owner" "$repo"
	return 0
}

# Private extra targets (ignored by Git): .security-audit.local holds KEY=value lines for the AUDIT_* names below; the
# environment wins. Read as data, never sourced.
audit_setting() {
	local key=$1 line
	if [ -n "$(printenv "$key" 2>/dev/null)" ]; then
		printenv "$key"
		return
	fi
	line=$(grep -E "^${key}=" "$(main_root)/.security-audit.local" 2>/dev/null | tail -n 1 || true)
	line=${line#*=}
	line=${line#\"}
	line=${line%\"}
	printf '%s' "$line"
}

OWN_REPO=$(own_repo)
AUDIT_REPOS=$(audit_setting AUDIT_REPOS)
AUDIT_REPOS=${AUDIT_REPOS:-$OWN_REPO}
AUDIT_ORGS=$(audit_setting AUDIT_ORGS)
AUDIT_RUNNER_REPO=$(audit_setting AUDIT_RUNNER_REPO)
AUDIT_RUNNER_REPO=${AUDIT_RUNNER_REPO:-$OWN_REPO}
AUDIT_DEPLOY_LABELS=$(audit_setting AUDIT_DEPLOY_LABELS)
AUDIT_PROTECTED_REPO=$(audit_setting AUDIT_PROTECTED_REPO)
AUDIT_PROTECTED_REPO=${AUDIT_PROTECTED_REPO:-$OWN_REPO}
AUDIT_CONTEXTS_FILE=${AUDIT_CONTEXTS_FILE:-$BASIC_ROOT/.agents/codex/ci-contexts.txt}
AUDIT_SECRET_SCAN=${AUDIT_SECRET_SCAN:-$BASIC_ROOT/bin/check/secret-scan.sh}
# Names of deploy variables and secrets that must live on repository level only.
AUDIT_DEPLOY_NAME_RE=${AUDIT_DEPLOY_NAME_RE:-'^DEPLOY_'}

# Without an address every anonymous request would end as "unreachable" and be skipped: stop instead (#1997).
gitea_url >/dev/null || exit 1

RESULTS=''
N_PASS=0 N_FAIL=0 N_SKIP=0

# record <PASS|FAIL|SKIP> <id> <detail>: prints the line and keeps it for the JSON report.
record() {
	local status=$1 id=$2 detail=$3
	printf '%-5s %-34s %s\n' "$status" "$id" "$detail"
	RESULTS=$(printf '%s\n%s' "$RESULTS" "$(jq -cn --arg s "$status" --arg i "$id" --arg d "$detail" '{status:$s,id:$i,detail:$d}')")
	case "$status" in PASS) N_PASS=$((N_PASS + 1)) ;; FAIL) N_FAIL=$((N_FAIL + 1)) ;; *) N_SKIP=$((N_SKIP + 1)) ;; esac
}

user_token_var() { printf '%s' "${AUDIT_TOKEN_VAR:-${GITEA_TOKEN_VAR:-GITEA_TOKEN}}"; }

# api_user / api_project: GET with the ordinary token or the repository admin token.
# Callers test the exit status; the token never leaves gitea_api and error bodies are dropped.
api_user() { (GITEA_TOKEN_VAR=$(user_token_var) gitea_api GET "$1" 2>/dev/null); }
api_project() { (GITEA_TOKEN_VAR=$PROJECT_TOKEN_VAR gitea_api GET "$1" 2>/dev/null); }
# anon_code <path-below-url> prints the HTTP status of an unauthenticated request ("000" when unreachable).
anon_code() { curl -s -o /dev/null --max-time 20 -w '%{http_code}' "$(gitea_url)$1" 2>/dev/null || printf 000; }
anon_body() { curl -s --max-time 20 "$(gitea_url)$1" 2>/dev/null || true; }

have_user_token() { [ -n "$(env_value "$(user_token_var)")" ]; }
have_project_token() { [ -n "$(env_value "$PROJECT_TOKEN_VAR")" ]; }

# Names of a variables or secrets listing; the values of variables are never read out of the JSON.
names_of() { jq -r 'if type=="array" then .[] else (.variables // .secrets // empty)[] end | .name' 2>/dev/null; }

check_repos_private() {
	local repo body private code token_ok=''
	if have_user_token; then
		api_user /user >/dev/null && token_ok=1
	fi
	for repo in $AUDIT_REPOS; do
		if ! have_user_token; then
			# No token: an anonymous 404 does not prove privacy (sign-in may be required), so only a 200 is a verdict.
			code=$(anon_code "/api/v1/repos/$repo")
			case "$code" in
			200) record FAIL "repo-private:$repo" 'PUBLIC: readable without a token' ;;
			*) record SKIP "repo-private:$repo" "no ordinary Gitea token ($(user_token_var)); anonymous HTTP $code proves nothing" ;;
			esac
		elif [ -z "$token_ok" ]; then
			record FAIL "repo-private:$repo" "cannot verify: $(user_token_var) is rejected or Gitea is unreachable"
		elif body=$(api_user "/repos/$repo"); then
			private=$(printf '%s' "$body" | jq -r '.private' 2>/dev/null)
			case "$private" in
			true) record PASS "repo-private:$repo" 'private' ;;
			false) record FAIL "repo-private:$repo" 'PUBLIC: anyone can read it' ;;
			*) record FAIL "repo-private:$repo" 'cannot verify: unexpected API answer' ;;
			esac
		else
			# A valid token gets every public repository, so a refusal means the repository is not public.
			record PASS "repo-private:$repo" 'not visible to this valid token, so not public'
		fi
	done
}

check_registration() {
	local body
	body=$(anon_body /user/sign_up)
	if [ -z "$body" ]; then
		record SKIP registration-disabled 'sign-up page not readable'
	elif printf '%s' "$body" | grep -qi 'registration is disabled'; then
		record PASS registration-disabled 'user registration is disabled'
	elif printf '%s' "$body" | grep -qi 'name="user_name"'; then
		record FAIL registration-disabled 'the sign-up form is open: anyone can register'
	else
		record SKIP registration-disabled 'sign-up page not recognised (language or Gitea version); check Site Administration'
	fi
}

# Inspect the own repository's registered runners. This cannot prove that a deploy label is absent
# from organisation or instance runners; that separate control is always left to DevOps.
check_runner_scope() {
	local repo_list label ids
	record SKIP runner-scope:instance 'instance scope belongs to DevOps'
	if ! have_project_token; then
		record SKIP runner-scope 'GITEA_BOT_TOKEN not set'
		return
	fi
	if [ -z "$AUDIT_DEPLOY_LABELS" ] || [ -z "$AUDIT_RUNNER_REPO" ]; then
		record SKIP runner-scope 'no AUDIT_DEPLOY_LABELS configured (environment or .security-audit.local)'
		return
	fi
	if ! repo_list=$(api_project "/repos/$AUDIT_RUNNER_REPO/actions/runners") ||
		! printf '%s' "$repo_list" | jq -e '(if type=="array" then . else .runners end) | type=="array"' >/dev/null 2>&1; then
		record FAIL runner-scope 'repository runner list not readable with GITEA_BOT_TOKEN'
		return
	fi
	for label in $AUDIT_DEPLOY_LABELS; do
		ids=$(printf '%s' "$repo_list" | jq -r --arg l "$label" '(if type=="array" then . else .runners end)[] | select(any(.labels[]?; .name == $l)) | .id' 2>/dev/null)
		if [ -z "$ids" ]; then
			record SKIP runner-scope "no repository runner with label $label registered for $AUDIT_RUNNER_REPO; broader scope belongs to DevOps"
		else
			record PASS runner-scope "label $label: runner id(s) $(printf '%s' "$ids" | tr '\n' ' ') registered for $AUDIT_RUNNER_REPO"
		fi
	done
}

# Inventory deploy names on the own repositories only. Their absence above repository level cannot be verified
# by basic-bot; never turn that missing visibility into a PASS or try an instance-admin credential.
check_secret_scope() {
	local repo org kind list names hits
	for org in $AUDIT_ORGS; do
		record SKIP "secrets-scope:org:$org" 'instance scope belongs to DevOps'
	done
	record SKIP secrets-scope:instance 'instance scope belongs to DevOps'
	if ! have_project_token; then
		record SKIP secrets-scope 'GITEA_BOT_TOKEN not set'
		return
	fi
	for repo in $AUDIT_REPOS; do
		hits=''
		for kind in variables secrets; do
			if ! list=$(api_project "/repos/$repo/actions/$kind") ||
				! printf '%s' "$list" | jq -e 'if type=="array" then true else (.variables // .secrets) | type=="array" end' >/dev/null 2>&1; then
				record FAIL "secrets-scope:repo:$repo" "$kind not readable with GITEA_BOT_TOKEN"
				continue 2
			fi
			names=$(printf '%s' "$list" | names_of | grep -E "$AUDIT_DEPLOY_NAME_RE" | tr '\n' ' ' || true)
			[ -z "$names" ] || hits="$hits $kind: $names"
		done
		record PASS "secrets-scope:repo:$repo" "repository deploy names inspected:$hits (broader scope not verified)"
	done
}

check_deploy_keys() {
	local repo keys writable
	if ! have_project_token; then
		record SKIP deploy-keys-readonly 'GITEA_BOT_TOKEN not set'
		return
	fi
	for repo in $AUDIT_REPOS; do
		if ! keys=$(api_project "/repos/$repo/keys"); then
			record FAIL "deploy-keys-readonly:$repo" 'deploy keys not readable with GITEA_BOT_TOKEN'
			continue
		fi
		writable=$(printf '%s' "$keys" | jq -r '[.[] | select(.read_only != true) | .title] | join(", ")' 2>/dev/null)
		if [ -n "$writable" ]; then
			record FAIL "deploy-keys-readonly:$repo" "write access for deploy key(s): $writable"
		else
			record PASS "deploy-keys-readonly:$repo" "$(printf '%s' "$keys" | jq 'length') deploy key(s), all read-only"
		fi
	done
}

# expected_contexts <develop|main> prints the required status contexts from the review wrapper's list: lines with the
# prefix main: count for main only, optional: lines never.
expected_contexts() {
	sed -E -e '/^#/d' -e '/^[[:space:]]*$/d' -e '/^optional:/d' "$AUDIT_CONTEXTS_FILE" |
		if [ "$1" = main ]; then sed -E 's/^main: *//'; else grep -v '^main:'; fi
}

check_branch_protection() {
	local branch rule want have missing extra approvals dismiss problems
	if ! have_project_token; then
		record SKIP branch-protection 'GITEA_BOT_TOKEN not set'
		return
	fi
	if [ ! -r "$AUDIT_CONTEXTS_FILE" ]; then
		record SKIP branch-protection "$AUDIT_CONTEXTS_FILE missing"
		return
	fi
	for branch in develop main; do
		if ! rule=$(api_project "/repos/$AUDIT_PROTECTED_REPO/branch_protections/$branch"); then
			record FAIL "branch-protection:$branch" 'rule not readable (branch not protected, or the token lacks repository admin)'
			continue
		fi
		want=$(expected_contexts "$branch" | sort -u)
		have=$(printf '%s' "$rule" | jq -r '.status_check_contexts[]?' 2>/dev/null | sort -u)
		missing=$(comm -23 <(printf '%s\n' "$want") <(printf '%s\n' "$have") | tr '\n' ';')
		extra=$(comm -13 <(printf '%s\n' "$want") <(printf '%s\n' "$have") | grep -c . || true)
		problems=''
		[ "$(printf '%s' "$rule" | jq -r '.enable_status_check')" = true ] || problems="$problems status checks off;"
		[ -z "$missing" ] || problems="$problems missing contexts: $missing"
		if [ "$branch" = develop ]; then
			approvals=$(printf '%s' "$rule" | jq -r '.required_approvals // 0')
			dismiss=$(printf '%s' "$rule" | jq -r '.dismiss_stale_approvals')
			[ "$approvals" -ge 1 ] 2>/dev/null || problems="$problems approvals required: $approvals;"
			[ "$dismiss" = true ] || problems="$problems stale approvals not dismissed;"
		fi
		if [ -n "$problems" ]; then
			record FAIL "branch-protection:$branch" "$problems"
		elif [ "$branch" = develop ]; then
			record PASS "branch-protection:$branch" "$(printf '%s\n' "$want" | grep -c .) required contexts, approval required, stale approvals dismissed ($extra more contexts)"
		else
			record PASS "branch-protection:$branch" "$(printf '%s\n' "$want" | grep -c .) required contexts ($extra more contexts)"
		fi
	done
}

check_secret_scan() {
	if [ ! -x "$AUDIT_SECRET_SCAN" ]; then
		record SKIP secret-scan "$AUDIT_SECRET_SCAN missing"
	elif ! command -v gitleaks >/dev/null 2>&1 && [ -z "${AUDIT_SECRET_SCAN_FORCE:-}" ]; then
		record SKIP secret-scan 'gitleaks missing (brew install gitleaks)'
	elif "$AUDIT_SECRET_SCAN" >/dev/null 2>&1; then
		record PASS secret-scan 'no secret in versioned files (bin/check/secret-scan.sh)'
	else
		record FAIL secret-scan 'bin/check/secret-scan.sh reports a finding; run it for the masked details'
	fi
}

# mode_of <file> prints the octal permission bits (BSD and GNU stat).
# GNU stat first: on GNU, `stat -f` means file system status and succeeds with unrelated output.
mode_of() { stat -L -c %a "$1" 2>/dev/null || stat -L -f %Lp "$1" 2>/dev/null; }

check_local_files() {
	local root=${AUDIT_LOCAL_ROOT:-$(main_root)} f mode seen=0 loose=''
	for f in "$root"/.env "$root"/.env.* "$root"/.accounts.json "$root"/.accounts.*.json; do
		[ -f "$f" ] || continue
		case "$f" in *.dist | *.dist.json | *.example) continue ;; esac
		seen=$((seen + 1))
		mode=$(mode_of "$f")
		if [ -z "$mode" ]; then
			loose="$loose $(basename "$f")(unreadable);"
		elif ! printf '%s' "$mode" | grep -Eq '^[0-7]{3,4}$' || [ $((8#$mode & 8#077)) -ne 0 ]; then
			loose="$loose $(basename "$f") $mode;"
		fi
	done
	if [ "$seen" -eq 0 ]; then
		record SKIP local-file-modes 'no .env or .accounts.json file in the checkout'
	elif [ -n "$loose" ]; then
		record FAIL local-file-modes "group or other can access:$loose (chmod 600)"
	else
		record PASS local-file-modes "$seen local secret file(s) are 0600 or stricter"
	fi
}

write_json() {
	printf '%s\n' "$RESULTS" | sed '/^$/d' | jq -s --arg url "$(gitea_url)" --arg at "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" \
		'{generated_at:$at, gitea:$url, summary:{pass:(map(select(.status=="PASS"))|length), fail:(map(select(.status=="FAIL"))|length), skip:(map(select(.status=="SKIP"))|length)}, controls:.}' >"$1"
	chmod 600 "$1"
}

main() {
	local PROJECT_TOKEN_VAR=GITEA_BOT_TOKEN json='' usage='Usage: bin/security-audit.sh [--json <file>]'
	while [ $# -gt 0 ]; do
		case "$1" in
		--json)
			[ -n "${2:-}" ] || die_with 2 "$usage"
			json=$2
			shift 2
			;;
		-h | --help)
			sed -n '2,9p' "$0"
			return 0
			;;
		*) die_with 2 "$usage" ;;
		esac
	done
	require_cmd jq curl
	if [ -z "$(env_value GITEA_BOT_TOKEN)" ] && [ -n "$(env_value GITEA_ADMIN_TOKEN)" ]; then
		PROJECT_TOKEN_VAR=GITEA_ADMIN_TOKEN
		info 'WARNING: GITEA_ADMIN_TOKEN is deprecated; rename it to GITEA_BOT_TOKEN and use the project bot token from DevOps. Compatibility lasts one release; the instance admin token is retired.'
	fi
	[ -n "$AUDIT_REPOS" ] || die 'No repository to audit: set GITEA_OWNER and GITEA_REPO, an origin remote, or AUDIT_REPOS'
	have_user_token || info "note: $(user_token_var) is empty; repository checks use anonymous requests"
	check_repos_private
	check_registration
	check_runner_scope
	check_secret_scope
	check_deploy_keys
	check_branch_protection
	check_secret_scan
	check_local_files
	printf 'Summary: %d PASS, %d FAIL, %d SKIP\n' "$N_PASS" "$N_FAIL" "$N_SKIP"
	[ -z "$json" ] || write_json "$json"
	[ "$N_FAIL" -eq 0 ]
}

# The test sources this file (SECURITY_AUDIT_LIB=1) and replaces the API functions.
if [ "${SECURITY_AUDIT_LIB:-0}" != 1 ]; then main "$@"; fi
