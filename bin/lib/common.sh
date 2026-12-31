# shellcheck shell=bash
# Shared helper functions of the tools under bin/ (plan/10-foundation/10-tooling.md).
# Bash 3.2, set -u; dependencies only jq, curl, git. Loaded via `. "$(dirname "$0")/lib/common.sh"`.
# Expand empty arrays under set -u only as ${arr[@]+"${arr[@]}"} (otherwise Bash 3.2 reports "unbound variable").

BASIC_ROOT=${BASIC_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}

die() {
	printf 'ERROR: %s\n' "$*" >&2
	exit 1
}

# die_with <exit-code> <message>
die_with() {
	local code=$1
	shift
	printf 'ERROR: %s\n' "$*" >&2
	exit "$code"
}

info() {
	printf '%s\n' "$*" >&2
}

# require_cmd <command>… aborts with a Homebrew hint if a command is missing.
require_cmd() {
	local cmd
	for cmd in "$@"; do
		command -v "$cmd" >/dev/null 2>&1 || die "$cmd missing (brew install $cmd)"
	done
}

# env_value <key> prints the value from the environment, otherwise from .env in the repository (last line wins).
# Enclosing quotes are removed; nothing is evaluated.
env_value() {
	local key=$1 value line
	value=$(printenv "$key" 2>/dev/null || true)
	if [ -z "$value" ] && [ "${GITEA_ENV_ONLY:-0}" != 1 ] && [ -f "$BASIC_ROOT/.env" ]; then
		line=$(LC_ALL=C grep -aE "^${key}=" "$BASIC_ROOT/.env" 2>/dev/null | tail -n 1 || true)
		value=${line#*=}
		value=${value%\"}
		value=${value#\"}
		value=${value%\'}
		value=${value#\'}
	fi
	printf '%s' "$value"
}

# gitea_url prints the address of the Gitea server. There is no default: without GITEA_URL the caller stops with this message.
gitea_url() {
	local url
	url=$(env_value GITEA_URL)
	[ -n "$url" ] || die "GITEA_URL is empty: this command needs a Gitea server. Set GITEA_URL (and GITEA_OWNER, GITEA_REPO) in .env, see docs/setup/git-gitea.md"
	printf '%s' "${url%/}"
}

gitea_repo_path() {
	local owner repo
	owner=$(env_value GITEA_OWNER)
	repo=$(env_value GITEA_REPO)
	printf '/repos/%s/%s' "${owner:-bassix}" "${repo:-basic}"
}

# gitea_api <method> <path> [json-file] calls the Gitea API and prints the response body.
# The token comes from the variable named by GITEA_TOKEN_VAR (default GITEA_TOKEN); GITEA_ACCEPT changes the
# Accept header (e.g. text/plain for .diff). The token is only in a header file with mode 600, never in the
# process list or in messages.
gitea_api() {
	local method=$1 path=$2 data=${3:-} token_var=${GITEA_TOKEN_VAR:-GITEA_TOKEN} token header rc base
	base=$(gitea_url) || exit 1
	token=$(env_value "$token_var")
	[ -n "$token" ] || die "$token_var is empty (entry in .env missing)"
	header=$(mktemp "${TMPDIR:-/tmp}/basic-gitea.XXXXXX")
	chmod 600 "$header"
	printf 'Authorization: token %s\n' "$token" >"$header"
	if [ -n "$data" ]; then
		curl -sS --fail-with-body --max-time 60 -X "$method" -H "@$header" -H "Accept: ${GITEA_ACCEPT:-application/json}" \
			-H 'Content-Type: application/json' --data-binary "@$data" "$base/api/v1$path"
	else
		curl -sS --fail-with-body --max-time 60 -X "$method" -H "@$header" -H "Accept: ${GITEA_ACCEPT:-application/json}" \
			"$base/api/v1$path"
	fi
	rc=$?
	rm -f "$header"
	return "$rc"
}

# gitea_list <path> reads a list page by page (limit=50) and prints a JSON array. Every page must be one array: an empty body, `null` or an
# object is an error, never an empty list, because for many callers "nothing" is the answer that lets something pass (#2611).
gitea_list() {
	local path=$1 page=1 sep='?' chunk all='[]' n head first=''
	case "$path" in *\?*) sep='&' ;; esac
	while :; do
		chunk=$(gitea_api GET "$path${sep}limit=50&page=$page") || return 1
		n=$(printf '%s' "$chunk" | jq -s 'if length == 1 and (.[0] | type) == "array" then .[0] | length else error("no list") end' 2>/dev/null) || {
			info "ERROR: the answer for $path (page $page) is no list"
			return 1
		}
		# Some endpoints (issue comments) ignore limit and page and return every entry on every page (#598): a later
		# page that starts with the first page's first entry ends the list and is not added again.
		head=$(printf '%s' "$chunk" | jq -c '.[0].id // .[0]')
		[ "$page" -gt 1 ] && [ "$n" -gt 0 ] && [ "$head" = "$first" ] && break
		[ "$page" -eq 1 ] && first=$head
		all=$(printf '%s\n%s' "$all" "$chunk" | jq -s 'add')
		# fewer than 50: the last page; more than 50: the server ignored the limit and returned everything
		[ "$n" -ne 50 ] && break
		page=$((page + 1))
	done
	printf '%s\n' "$all"
}

# gitea_commit_status <sha> prints {"state":…,"statuses":[{"id":…,"context":…,"status":…}]} of a commit from all pages; the only reader of
# the combined status in bin/. A page holds at most 50 contexts, and `state` and `total_count` of an answer count that page alone (#2882), so
# the state is computed here: failure when a context failed or has an error, pending when one is pending or there is none, success when all
# are success or skipped, otherwise warning. The pages are read up to the one behind the last, which the server answers with this commit,
# `statuses` null, `total_count` 0 and `state` pending; only that ends the list. Every other page without statuses is an error.
# The server lists the newest first: a status that changes during the reading moves to the front, past the pages already read, and pushes
# another context on to a second page. Such a list is read again, three times at most.
# The two contexts below report about a run and decide nothing, so nobody waits for them: while they are pending they are left out (#3068).
# Budget measures the time after all other jobs. Notify belongs to the night, and Gitea shows it as pending until its needs have ended. With
# any other state they count like every context, and every other pending context keeps the state pending.
GITEA_STATUS_UNAWAITED='["CI / Pipeline · Budget (pull_request)", "CI / Nightly · Notify (pull_request)"]'
gitea_commit_status() {
	local path chunk rows all page try=1 repeated
	path="$(gitea_repo_path)/commits/$1/status"
	while [ "$try" -le 3 ]; do
		all='[]' page=1 repeated=0
		while :; do
			[ "$page" -le 20 ] || {
				info "ERROR: the status of $1 does not end after 20 pages"
				return 1
			}
			chunk=$(gitea_api GET "$path?limit=50&page=$page") || {
				info "ERROR: page $page of the status of $1 is not readable"
				return 1
			}
			rows=$(printf '%s' "$chunk" | jq -cs --arg sha "$1" '
				if length != 1 or (.[0] | type) != "object" then error("no list")
				elif (.[0] | has("statuses") and .statuses == null and .total_count == 0 and .state == "pending" and .sha == $sha) then []
				elif (.[0].statuses | type == "array" and length > 0) then .[0].statuses
				else error("no list") end
				| map({id: (.id // 0), context, status: (.status // .state)})
				| if all(.[]; (.context | type) == "string" and (.status | type) == "string") then . else error("no status") end
				| group_by(.context) | map(max_by(.id))' 2>/dev/null) || {
				info "ERROR: page $page of the status of $1 is no list of statuses"
				return 1
			}
			[ "$rows" != '[]' ] || break
			repeated=$(printf '%s\n%s' "$all" "$rows" | jq -s '(.[0] | map(.context)) as $seen | [.[1][] | select(.context as $c | $seen | index($c) != null)] | length') || return 1
			[ "$repeated" = 0 ] || break
			all=$(printf '%s\n%s' "$all" "$rows" | jq -cs 'add') || return 1
			page=$((page + 1))
		done
		if [ "$repeated" = 0 ]; then
			printf '%s' "$all" | jq -c --argjson unawaited "$GITEA_STATUS_UNAWAITED" '
				map(select((.status == "pending" and (.context as $c | $unawaited | index($c) != null)) | not))
				| {state: (if any(.[]; .status == "failure" or .status == "error") then "failure"
				elif length == 0 or any(.[]; .status == "pending") then "pending"
				elif all(.[]; .status == "success" or .status == "skipped") then "success"
				else "warning" end), statuses: .}'
			return
		fi
		try=$((try + 1))
	done
	info "ERROR: the status of $1 changed during every reading, or the server repeats a page"
	return 1
}

# fmt_epoch <epoch> <format> formats a point in time in Europe/Berlin (BSD and GNU date).
fmt_epoch() {
	TZ=Europe/Berlin date -r "$1" "+$2" 2>/dev/null || TZ=Europe/Berlin date -d "@$1" "+$2"
}

# now_epoch prints the current time; AI_LOG_NOW (epoch) fixes it (tests).
now_epoch() {
	if [ -n "${AI_LOG_NOW:-}" ]; then
		printf '%s' "$AI_LOG_NOW"
	else
		date '+%s'
	fi
}

# main_root prints the top level of the main working copy, the one that owns the shared Git directory, also when
# called from a linked worktree under .cache/worktrees/; without Git or for a bare layout BASIC_ROOT (#50).
main_root() {
	local common
	common=$(git -C "$BASIC_ROOT" rev-parse --path-format=absolute --git-common-dir 2>/dev/null) || common=''
	case "$common" in
	*/.git) printf '%s' "${common%/.git}" ;;
	*) printf '%s' "$BASIC_ROOT" ;;
	esac
}

# main_path <path> prints an absolute path unchanged and resolves a relative one against the main working copy, so a
# relative AI_LOG_DIR (as in .env.dist) never depends on the directory a hook or wrapper happens to run in (#50).
main_path() {
	case "$1" in
	/*) printf '%s' "$1" ;;
	*) printf '%s/%s' "$(main_root)" "$1" ;;
	esac
}

# graphify_ensure <checkout> gives a checkout a current Graphify index after a scripted checkout (#517). It runs the
# wrapper of this copy of the scripts, never code of the checkout itself, so a PR head under review is not executed.
# Skipped for a checkout without Graphify and with BASIC_GRAPHIFY=0 (tests); a failure only warns, lookups then fall
# back to rg.
graphify_ensure() {
	local wrapper
	[ "${BASIC_GRAPHIFY:-1}" = 1 ] || return 0
	wrapper="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/graphify.sh"
	[ -x "$wrapper" ] && [ -f "$1/bin/lib/graphify.py" ] || return 0
	"$wrapper" ensure --root "$1" >&2 ||
		info "WARNING: no current Graphify index in $1; run bin/graphify.sh ensure there (#517)"
}

# same_repository <dir> succeeds when <dir> is a worktree of this repository (same shared Git directory).
same_repository() {
	local mine theirs
	mine=$(git -C "$BASIC_ROOT" rev-parse --path-format=absolute --git-common-dir 2>/dev/null) || return 1
	theirs=$(git -C "$1" rev-parse --path-format=absolute --git-common-dir 2>/dev/null) || return 1
	[ "$mine" = "$theirs" ]
}

# issue_of_branch <branch> prints <n> of a branch <type>/<n>-…, otherwise nothing.
issue_of_branch() {
	local branch=$1
	case "$branch" in
	*/[0-9]*-*)
		branch=${branch#*/}
		printf '%s' "${branch%%-*}"
		;;
	esac
}

# current_issue [dir] prints the issue number, else null. Order (#50): AI_ISSUE, the branch of <dir> (the directory
# the agent works in) when it is a worktree of this repository, the branch of BASIC_ROOT, null.
current_issue() {
	local dir=${1:-} issue=''
	if [ -n "${AI_ISSUE:-}" ]; then
		printf '%s' "$AI_ISSUE"
		return 0
	fi
	if [ -n "$dir" ] && [ -d "$dir" ] && same_repository "$dir"; then
		issue=$(issue_of_branch "$(git -C "$dir" rev-parse --abbrev-ref HEAD 2>/dev/null)")
	fi
	[ -n "$issue" ] || issue=$(issue_of_branch "$(git -C "$BASIC_ROOT" rev-parse --abbrev-ref HEAD 2>/dev/null)")
	printf '%s' "${issue:-null}"
}

# backend_php <arguments…> runs PHP with the memory limit of production (docker/php/conf.d/app.ini). The PHP of the host may
# stop at 128 MB, too little for the console of a project (#3037). Composer needs no help: it passes its own limit on.
backend_php() { php -d memory_limit=512M "$@"; }

# sanitize_name <text> leaves only [a-z0-9-] for file name parts.
sanitize_name() {
	printf '%s' "$1" | tr 'A-Z' 'a-z' | tr -c 'a-z0-9-' '-' | sed -e 's/--*/-/g' -e 's/^-//' -e 's/-$//'
}

# sanitize_id <text> leaves only [A-Za-z0-9._:-] for YAML values such as session IDs and model names.
sanitize_id() {
	printf '%s' "$1" | tr -c 'A-Za-z0-9._:-' '_'
}

# changelog_heading_re <X.Y.Z> prints the ERE of a CHANGELOG.md version heading: `## [X.Y.Z]`, `## vX.Y.Z` or
# `## [vX.Y.Z]`, optionally followed by a date or other text (release-publish.sh).
changelog_heading_re() {
	local number_re
	number_re=$(printf '%s' "$1" | sed 's/\./[.]/g')
	printf '%s' "^## (\\[v?$number_re\\]|v$number_re)([[:space:]]|\$)"
}
