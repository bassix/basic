#!/bin/bash
# Sets up labels, milestones, repo settings and branch protection in Gitea and reads everything back
# (plan/10-foundation/10-tooling.md R-10-14, AK-10-08; plan/10-foundation/14-pipeline.md R-14-06, R-14-08, R-14-15, R-14-16).
# Usage: bin/gitea-bootstrap.sh [--apply] [--stage 1|2] [--protection 1|2 --decision <issue>]
#
#   no options        create labels and milestones idempotently (missing ones via POST, existing ones stay unchanged),
#                     only read repo settings and branch protection and report them against the target
#   --apply           set deviating repo settings via PATCH and read them back (token GITEA_TOKEN)
#   --stage <n>       target stage of the branch protection for the comparison (R-14-06); default: the stage of --protection,
#                     otherwise 2 if .gitea/workflows/ci.yml exists, otherwise 1
#   --protection <n>  set branch protection develop and main to stage n (H3). Conditions, each with its own abort message:
#                     GITEA_BOT_TOKEN (or legacy GITEA_ADMIN_TOKEN) is in the environment, distinct from GITEA_TOKEN*;
#                     --decision <issue> names a closed issue with label type:decision; the confirmation
#                     "Set stage <n>" is read from /dev/tty (BOOTSTRAP_TTY overrides the path, tests).
#
# Environment: GITEA_URL, GITEA_OWNER, GITEA_REPO, GITEA_TOKEN (read, labels, milestones, repo settings),
#   GITEA_BOT_TOKEN (repository admin, environment only; legacy fallback GITEA_ADMIN_TOKEN),
#   APPROVAL_WHITELIST (stage 2 logins, default "codex-bot claude-bot bassix"),
#   STATUS_CHECK_CONTEXTS (stage 2: contexts from ci.yml, separated by semicolons; otherwise those already set).
#   Use .agents/codex/ci-contexts.txt: omit optional: entries, and include main: entries only for main.
#   Frontend · E2E admin, site, layout and Visual are `main:` entries (they do not run for a PR to develop, #1056); Frontend · E2E report is best effort only.
# Output line by line on stdout: present|created|MISSING <name>, ok|set|DEVIATION <key>, NOTE …, and a summary at the
# end. Exit 0 only without deviations, otherwise 1. Tokens never appear in output or arguments.
set -u
export GITEA_ENV_ONLY=1

# shellcheck source=lib/common.sh
. "$(dirname "$0")/lib/common.sh"
require_cmd jq curl

STAGE1_PATTERNS='plan/**;ai-log/**;docs/**;README.md;AGENTS.md;CLAUDE.md;.agents/**;.claude/**;.codex/**;.env.dist;LICENSE;CHANGELOG.md;UPGRADING.md'
STAGE2_PATTERNS='ai-log/**;docs/retro/**;docs/qa/results/**;docs/audit/**;README.md;CHANGELOG.md'

# Name|color|description
LABELS='step:foundation|0e8a16|Steps 10-14
step:design|1d76db|Steps 21-23
step:features|5319e7|Steps 31-36
step:starter|fbca04|Step 41
type:bug|d73a4a|Bug
type:decision|c5def5|Decision by the client
type:flaky|f9d0c4|Flaky test, cause unknown
type:lesson|e4e669|Lesson for plan/01-lessons.md'

# Title||description
MILESTONES='v0.1.0||Release v0.1.0
v0.2.0||Release v0.2.0
v0.3.0||Release v0.3.0
v0.4.0||Release v0.4.0
v0.5.0||Release v0.5.0
v1.0.0||Release v1.0.0'

# Key and target value (JSON) of the repo settings, R-14-06 and R-14-07 (revised 2026-10-28, #272: merge commits allowed for
# release and hotfix PRs into main and the back-merges into develop; squash stays the default for feature PRs)
REPO_WANT='allow_merge_commits true
allow_rebase false
allow_rebase_explicit false
allow_squash_merge true
allow_fast_forward_only_merge false
allow_manual_merge false
default_merge_style "squash"
default_delete_branch_after_merge true
allow_rebase_update true'

usage() {
	sed -n '2,/^set -u/p' "$0" | sed -e '$d' -e 's/^# \{0,1\}//' >&2
}

is_number() {
	printf '%s' "${1:-}" | grep -Eq '^[0-9]+$'
}

APPLY=0 STAGE='' PROTECTION='' DECISION=''
while [ $# -gt 0 ]; do
	case "$1" in
	--apply) APPLY=1 ;;
	--stage)
		[ $# -ge 2 ] || die "--stage needs 1 or 2"
		STAGE=$2
		shift
		;;
	--protection)
		[ $# -ge 2 ] || die "--protection needs 1 or 2"
		PROTECTION=$2
		shift
		;;
	--decision)
		[ $# -ge 2 ] || die "--decision needs an issue number"
		DECISION=$2
		shift
		;;
	-h | --help)
		usage
		exit 0
		;;
	*)
		usage
		die "Unknown option '$1'"
		;;
	esac
	shift
done

case "$STAGE" in '' | 1 | 2) ;; *) die "--stage allows only 1 or 2" ;; esac
case "$PROTECTION" in '' | 1 | 2) ;; *) die "--protection allows only 1 or 2" ;; esac
if [ -n "$PROTECTION" ] && [ -z "$DECISION" ]; then
	die "--protection needs --decision <issue> (closed issue with label type:decision)"
fi
if [ -n "$DECISION" ] && [ -z "$PROTECTION" ]; then
	die "--decision applies only together with --protection"
fi
if [ -n "$DECISION" ] && ! is_number "$DECISION"; then
	die "--decision expects an issue number (digits only)"
fi

if [ -n "$STAGE" ] && [ -n "$PROTECTION" ] && [ "$STAGE" != "$PROTECTION" ]; then
	die "--stage $STAGE and --protection $PROTECTION contradict each other"
fi
if [ -z "$STAGE" ]; then
	if [ -n "$PROTECTION" ]; then
		STAGE=$PROTECTION
	elif [ -f "$BASIC_ROOT/.gitea/workflows/ci.yml" ]; then
		STAGE=2
	else
		STAGE=1
	fi
fi

# Human-operated repository administration only; never supplied to agent children.
PROTECTION_TOKEN_VAR=GITEA_BOT_TOKEN
if [ -z "${GITEA_BOT_TOKEN:-}" ] && [ -n "${GITEA_ADMIN_TOKEN:-}" ]; then
	PROTECTION_TOKEN_VAR=GITEA_ADMIN_TOKEN
	info 'WARNING: GITEA_ADMIN_TOKEN is deprecated; rename it to GITEA_BOT_TOKEN and use the project bot token from DevOps. Compatibility lasts one release; the instance admin token is retired.'
fi

APPROVAL_WHITELIST=${APPROVAL_WHITELIST:-"codex-bot claude-bot bassix"}
for login in $(printf '%s' "$APPROVAL_WHITELIST" | tr ',;' '  '); do
	printf '%s' "$login" | grep -Eq '^[A-Za-z0-9][A-Za-z0-9._-]*$' || die "APPROVAL_WHITELIST contains an invalid login"
done

[ -n "$(env_value GITEA_TOKEN)" ] || die "GITEA_TOKEN is empty in the environment"

WORK=$(mktemp -d "${TMPDIR:-/tmp}/basic-bootstrap.XXXXXX")
trap 'rm -rf "$WORK"' EXIT
REPO=$(gitea_repo_path)
DEVIATIONS=0
HINTS=0

# ---------------------------------------------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------------------------------------------

section() {
	printf '== %s\n' "$*"
}

report_deviation() {
	DEVIATIONS=$((DEVIATIONS + 1))
	printf 'DEVIATION %s\n' "$*"
}

report_hint() {
	HINTS=$((HINTS + 1))
	printf 'NOTE %s\n' "$*"
}

# api_read <path> <output-file> reads via GET with GITEA_TOKEN; errors lead to a return value ≠ 0.
api_read() {
	gitea_api GET "$1" >"$2" </dev/null
}

# json_list <text> prints a list of words (separator space, comma, semicolon, newline) as a JSON array.
json_list() {
	printf '%s' "$1" | tr ',;\n' '   ' | tr -s ' ' '\n' | jq -R -s -c 'split("\n") | map(select(length > 0)) | unique'
}

# json_patterns <text> prints file patterns (separator semicolon) as a sorted set.
json_patterns() {
	jq -n -c --arg s "$1" '$s | split(";") | map(select(length > 0)) | sort'
}

PATTERN_EXPR='(.unprotected_file_patterns // "" | split(";") | map(select(length > 0)) | sort)'

# ---------------------------------------------------------------------------------------------------------------
# Conditions for writing the branch protection (H3); they run before any other work
# ---------------------------------------------------------------------------------------------------------------

# admin_token_is_reused <token> checks bot tokens supplied through the environment.
admin_token_is_reused() {
	local admin=$1 name value
	for name in $(compgen -v GITEA_TOKEN); do
		[ "$name" = GITEA_TOKEN_VAR ] && continue
		value=${!name}
		[ -n "$value" ] && [ "$value" = "$admin" ] && return 0
	done
	return 1
}

require_protection_conditions() {
	local admin issue_file
	admin=$(printenv "$PROTECTION_TOKEN_VAR" 2>/dev/null || true)
	[ -n "$admin" ] || die "GITEA_BOT_TOKEN or GITEA_ADMIN_TOKEN must be set in the environment (human-operated repository admin, never read from .env); branch protection stays unchanged"
	if admin_token_is_reused "$admin"; then
		die "$PROTECTION_TOKEN_VAR matches a value of the GITEA_TOKEN* keys; branch protection needs a separate repository admin token"
	fi
	issue_file="$WORK/decision.json"
	api_read "$REPO/issues/$DECISION" "$issue_file" 2>/dev/null || die "Decision issue #$DECISION not readable"
	jq -e '(.pull_request // null) == null' "$issue_file" >/dev/null 2>&1 || die "#$DECISION is a pull request, not a decision issue"
	jq -e '[.labels[]?.name] | index("type:decision") != null' "$issue_file" >/dev/null 2>&1 ||
		die "Decision issue #$DECISION does not carry the label type:decision"
	jq -e '.state == "closed"' "$issue_file" >/dev/null 2>&1 ||
		die "Decision issue #$DECISION is still open (the decision must be closed before setting)"
}

# confirm_protection reads "Set stage <n>" from BOOTSTRAP_TTY (default /dev/tty).
confirm_protection() {
	local tty=${BOOTSTRAP_TTY:-/dev/tty} expected answer
	expected="Set stage $PROTECTION"
	printf 'Branch protection develop and main will be set to stage %s (decision #%s).\nType "%s" to confirm: ' \
		"$PROTECTION" "$DECISION" "$expected" >&2
	answer=$({
		a=''
		IFS= read -r a <"$tty"
		printf '%s' "$a"
	} 2>/dev/null)
	printf '\n' >&2
	answer=${answer%$'\r'}
	[ "$answer" = "$expected" ] || die "Confirmation missing or wrong (expected \"$expected\"); branch protection stays unchanged"
}

# ---------------------------------------------------------------------------------------------------------------
# Labels and milestones (R-10-14, AK-10-08)
# ---------------------------------------------------------------------------------------------------------------

has_item() {
	jq -e --arg k "$2" --arg n "$3" 'any(.[]; .[$k] == $n)' "$1" >/dev/null 2>&1
}

# ensure_items label|milestone creates what is missing, reads back and reports per entry present|created|MISSING.
ensure_items() {
	local kind=$1 list_path key table name color desc created='' file
	case "$kind" in
	label)
		list_path="$REPO/labels?limit=50"
		key=name
		table=$LABELS
		;;
	milestone)
		list_path="$REPO/milestones?state=all&limit=50"
		key=title
		table=$MILESTONES
		;;
	esac
	file="$WORK/$kind.json"
	api_read "$list_path" "$file" || die "$kind list not readable"
	jq -e 'type == "array"' "$file" >/dev/null 2>&1 || die "$kind list has an unexpected format"
	while IFS='|' read -r name color desc; do
		[ -n "$name" ] || continue
		has_item "$file" "$key" "$name" && continue
		if [ "$kind" = label ]; then
			jq -n --arg name "$name" --arg color "#$color" --arg description "$desc" \
				'{name: $name, color: $color, description: $description}' >"$WORK/body.json"
			gitea_api POST "$REPO/labels" "$WORK/body.json" >/dev/null </dev/null || die "Label $name could not be created"
		else
			jq -n --arg title "$name" --arg description "$desc" '{title: $title, description: $description}' >"$WORK/body.json"
			gitea_api POST "$REPO/milestones" "$WORK/body.json" >/dev/null </dev/null || die "Milestone $name could not be created"
		fi
		created="$created|$name|"
	done <<EOF
$table
EOF
	if [ -n "$created" ]; then
		api_read "$list_path" "$file" || die "$kind list not readable after creating"
	fi
	while IFS='|' read -r name color desc; do
		[ -n "$name" ] || continue
		if has_item "$file" "$key" "$name"; then
			case "$created" in
			*"|$name|"*) printf 'created %s\n' "$name" ;;
			*) printf 'present %s\n' "$name" ;;
			esac
		else
			DEVIATIONS=$((DEVIATIONS + 1))
			printf 'MISSING %s\n' "$name"
		fi
	done <<EOF
$table
EOF
}

# ---------------------------------------------------------------------------------------------------------------
# Repo settings (R-14-06, R-14-07, R-14-16)
# ---------------------------------------------------------------------------------------------------------------

# check_repo <file> pre|post sets REPO_DEV (number of deviations) and REPO_PATCH (JSON of the deviating keys).
check_repo() {
	local file=$1 mode=$2 key want have
	REPO_DEV=0
	REPO_PATCH='{}'
	while read -r key want; do
		[ -n "$key" ] || continue
		have=$(jq -c --arg k "$key" '.[$k]' "$file")
		if [ "$have" = "$want" ]; then
			if [ "$mode" = post ]; then
				case "$REPO_PATCHED" in *" $key "*) printf 'set %s=%s\n' "$key" "$have" ;; esac
			else
				printf 'ok %s=%s\n' "$key" "$have"
			fi
		else
			REPO_DEV=$((REPO_DEV + 1))
			REPO_PATCH=$(printf '%s' "$REPO_PATCH" | jq -c --arg k "$key" --argjson v "$want" '. + {($k): $v}')
			if [ "$mode" = post ]; then
				printf 'DEVIATION %s remains after setting: is %s, should be %s\n' "$key" "$have" "$want"
			else
				printf 'DEVIATION %s: is %s, should be %s\n' "$key" "$have" "$want"
			fi
		fi
	done <<EOF
$REPO_WANT
EOF
}

REPO_PATCHED=''
repo_settings() {
	local file="$WORK/repo.json"
	api_read "$REPO" "$file" || die "Repository settings not readable"
	jq -e 'type == "object"' "$file" >/dev/null 2>&1 || die "Repository settings have an unexpected format"
	check_repo "$file" pre
	if [ "$REPO_DEV" -gt 0 ]; then
		if [ "$APPLY" -eq 1 ]; then
			REPO_PATCHED=" $(printf '%s' "$REPO_PATCH" | jq -r 'keys | join(" ")') "
			printf '%s' "$REPO_PATCH" >"$WORK/repo-patch.json"
			gitea_api PATCH "$REPO" "$WORK/repo-patch.json" >/dev/null </dev/null || die "Repo settings could not be set"
			api_read "$REPO" "$file" || die "Repository settings not readable after setting"
			check_repo "$file" post
		else
			info "Repo settings deviate; set them with --apply"
		fi
		DEVIATIONS=$((DEVIATIONS + REPO_DEV))
	fi
	report_hint "allow_forks: cannot be checked via the repo API (site or organization setting)"
}

# ---------------------------------------------------------------------------------------------------------------
# Branch protection develop and main (R-14-06)
# ---------------------------------------------------------------------------------------------------------------

# pchk <file> <label> <jq-expression> <target-json> reports ok or DEVIATION and counts PROT_DEV.
pchk() {
	local have
	have=$(jq -c "$3" "$1" 2>/dev/null) || have='?'
	if [ "$have" = "$4" ]; then
		printf 'ok %s\n' "$2"
	else
		PROT_DEV=$((PROT_DEV + 1))
		printf 'DEVIATION %s: is %s, should be %s\n' "$2" "$have" "$4"
	fi
}

# check_protection <file> <stage> <branch> sets PROT_DEV.
check_protection() {
	local file=$1 stage=$2 branch=$3 patterns outdated=false
	[ "$branch" != main ] || outdated=true
	PROT_DEV=0
	patterns=$STAGE1_PATTERNS
	if [ "$stage" = 2 ]; then
		patterns=$STAGE2_PATTERNS
	fi
	pchk "$file" enable_push '.enable_push' true
	pchk "$file" enable_push_whitelist '.enable_push_whitelist' true
	pchk "$file" push_whitelist_usernames '(.push_whitelist_usernames // [] | unique)' '["bassix"]'
	pchk "$file" push_whitelist_teams '(.push_whitelist_teams // [])' '[]'
	pchk "$file" push_whitelist_deploy_keys '.push_whitelist_deploy_keys' false
	pchk "$file" unprotected_file_patterns "$PATTERN_EXPR" "$(json_patterns "$patterns")"
	pchk "$file" block_on_outdated_branch '.block_on_outdated_branch' "$outdated"
	pchk "$file" block_on_rejected_reviews '.block_on_rejected_reviews' true
	pchk "$file" block_admin_merge_override '.block_admin_merge_override' false
	pchk "$file" required_approvals '.required_approvals' 1
	if [ "$stage" = 2 ]; then
		pchk "$file" enable_status_check '.enable_status_check' true
		pchk "$file" status_check_contexts_nonempty '((.status_check_contexts // []) | length > 0)' true
	fi
	pchk "$file" enable_approvals_whitelist '.enable_approvals_whitelist' true
	pchk "$file" approvals_whitelist_username '(.approvals_whitelist_username // [] | unique)' "$(json_list "$APPROVAL_WHITELIST")"
	pchk "$file" dismiss_stale_approvals '.dismiss_stale_approvals' true
}

# read_protection <file> <branch> returns nonzero if protection is missing or unreadable.
read_protection() {
	(
		# Use repository admin rights for protection reads too, including the read-back after PATCH.
		[ -z "${!PROTECTION_TOKEN_VAR:-}" ] || export GITEA_TOKEN_VAR=$PROTECTION_TOKEN_VAR
		gitea_api GET "$REPO/branch_protections/$2"
	) >"$1" 2>/dev/null </dev/null && jq -e 'type == "object"' "$1" >/dev/null 2>&1
}

# build_protection_body <stage> <output-file> <branch> builds the target PATCH body.
build_protection_body() {
	local stage=$1 out=$2 branch=$3 patterns contexts='[]' logins status=false raw outdated=false
	[ "$branch" != main ] || outdated=true
	logins=$(json_list "$APPROVAL_WHITELIST")
	[ "$logins" != '[]' ] || die "APPROVAL_WHITELIST is empty"
	patterns=$STAGE1_PATTERNS
	if [ "$stage" = 2 ]; then
		patterns=$STAGE2_PATTERNS
		status=true
		raw=$(env_value STATUS_CHECK_CONTEXTS)
		if [ -n "$raw" ]; then
			contexts=$(printf '%s' "$raw" | tr ';' '\n' | jq -R -s -c 'split("\n") | map(gsub("^ +| +$"; "")) | map(select(length > 0))')
		else
			contexts=$(jq -c '.status_check_contexts // []' "$WORK/protection.json" 2>/dev/null || printf '[]')
		fi
		printf '%s' "$contexts" | jq -e 'length > 0 and all(.[]; test("^[A-Za-z0-9][A-Za-z0-9 ._/():·-]*$"))' >/dev/null 2>&1 ||
			die "Stage 2 needs the status check contexts from ci.yml (STATUS_CHECK_CONTEXTS=\"context1;context2\"), valid and not empty"
	fi
	jq -n \
		--arg patterns "$patterns" \
		--argjson status "$status" \
		--argjson contexts "$contexts" \
		--argjson outdated "$outdated" \
		--argjson logins "$logins" \
		'{
			enable_push: true, enable_push_whitelist: true, push_whitelist_usernames: ["bassix"],
			push_whitelist_teams: [], push_whitelist_deploy_keys: false,
			unprotected_file_patterns: $patterns,
			block_on_outdated_branch: $outdated, block_on_rejected_reviews: true, block_admin_merge_override: false,
			required_approvals: 1,
			enable_status_check: $status, status_check_contexts: $contexts,
			enable_approvals_whitelist: true, approvals_whitelist_username: $logins,
			dismiss_stale_approvals: true
		}' >"$out"
}

branch_protection() {
	local branch=$1 file="$WORK/protection.json" pre_dev
	if ! read_protection "$file" "$branch"; then
		report_deviation "Branch protection $branch: missing or not readable"
		[ -z "$PROTECTION" ] || die "Branch protection $branch does not exist; creating it is not part of this script (PATCH only)"
		return 0
	fi
	check_protection "$file" "$STAGE" "$branch"
	pre_dev=$PROT_DEV
	if [ -z "$PROTECTION" ]; then
		DEVIATIONS=$((DEVIATIONS + pre_dev))
		[ "$pre_dev" -eq 0 ] || info "Branch protection deviates from stage $STAGE; set it only with --protection $STAGE --decision <issue> (H3)"
		return 0
	fi
	if [ "$pre_dev" -eq 0 ]; then
		printf 'Branch protection already matches stage %s, nothing to write\n' "$PROTECTION"
		return 0
	fi
	build_protection_body "$PROTECTION" "$WORK/protection-patch.json" "$branch"
	confirm_protection
	if ! (
		GITEA_TOKEN_VAR=$PROTECTION_TOKEN_VAR
		export GITEA_TOKEN_VAR
		gitea_api PATCH "$REPO/branch_protections/$branch" "$WORK/protection-patch.json" >/dev/null </dev/null
	); then
		die "Branch protection could not be set (check token or permissions)"
	fi
	read_protection "$file" "$branch" || die "Branch protection not readable after setting"
	section "Branch protection $branch after setting (stage $PROTECTION)"
	check_protection "$file" "$PROTECTION" "$branch"
	DEVIATIONS=$((DEVIATIONS + PROT_DEV))
	[ "$PROT_DEV" -ne 0 ] || printf 'set Branch protection %s stage %s\n' "$branch" "$PROTECTION"
}

# ---------------------------------------------------------------------------------------------------------------
# Flow
# ---------------------------------------------------------------------------------------------------------------

[ -z "$PROTECTION" ] || require_protection_conditions

section "Labels"
ensure_items label
section "Milestones"
ensure_items milestone
section "Repo settings"
repo_settings
for branch in develop main; do
	section "Branch protection $branch (target stage $STAGE)"
	branch_protection "$branch"
done

printf 'Summary: %s deviation(s), %s note(s)\n' "$DEVIATIONS" "$HINTS"
[ "$DEVIATIONS" -eq 0 ]
