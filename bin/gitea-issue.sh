#!/bin/bash
# Creates a Gitea issue via the REST API (plan/10-foundation/10-tooling.md R-10-13, MAY; the standard way is `tea`).
# Usage: bin/gitea-issue.sh <title> <body-file> [--milestone vX.Y.0] [--label <name>]…
#   <title>       Issue title (1 to 255 characters, one line)
#   <body-file>   File with the body (Markdown), e.g. based on .gitea/ISSUE_TEMPLATE/work-package.md
#   --milestone   Title of an open milestone (v0.1.0 …); resolved to its ID
#   --label       Name of an existing label (may be repeated); resolved to its ID
# Environment: GITEA_URL, GITEA_OWNER, GITEA_REPO, GITEA_TOKEN (from the environment or .env, never in the repository).
# Output: #<number> <url>. Nothing else on stdout; errors on stderr, exit 1.
set -u

# shellcheck source=lib/common.sh
. "$(dirname "$0")/lib/common.sh"
require_cmd jq curl

usage() {
	sed -n '2,/^set -u/p' "$0" | sed -e '$d' -e 's/^# \{0,1\}//' >&2
}

TITLE='' FILE='' MILESTONE='' LABELS=()
POSITIONAL=0 OPTIONS_DONE=0
while [ $# -gt 0 ]; do
	if [ "$OPTIONS_DONE" -eq 0 ]; then
		case "$1" in
		--)
			OPTIONS_DONE=1
			shift
			continue
			;;
		--milestone)
			[ $# -ge 2 ] || die "--milestone needs a milestone title"
			MILESTONE=$2
			shift 2
			continue
			;;
		--label)
			[ $# -ge 2 ] || die "--label needs a label name"
			LABELS+=("$2")
			shift 2
			continue
			;;
		-h | --help)
			usage
			exit 0
			;;
		-*)
			usage
			die "Unknown option '$1'"
			;;
		esac
	fi
	POSITIONAL=$((POSITIONAL + 1))
	case "$POSITIONAL" in
	1) TITLE=$1 ;;
	2) FILE=$1 ;;
	*) die "Too many arguments (expected: <title> <body-file>)" ;;
	esac
	shift
done

[ "$POSITIONAL" -eq 2 ] || {
	usage
	die "Usage: gitea-issue.sh <title> <body-file> [--milestone vX.Y.0] [--label <name>]…"
}
[ -n "$TITLE" ] || die "The title is empty"
[ "${#TITLE}" -le 255 ] || die "The title is longer than 255 characters"
case "$TITLE" in *$'\n'* | *$'\r'*) die "The title must be a single line" ;; esac
[ -f "$FILE" ] && [ -r "$FILE" ] || die "Body file $FILE not readable"
if [ -n "$MILESTONE" ]; then
	printf '%s' "$MILESTONE" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+$' || die "Milestone '$MILESTONE' does not have the form vX.Y.Z"
fi
for label in ${LABELS[@]+"${LABELS[@]}"}; do
	printf '%s' "$label" | grep -Eq '^[A-Za-z0-9][A-Za-z0-9:._/-]*$' || die "Label '$label' contains invalid characters"
done

[ -n "$(env_value GITEA_TOKEN)" ] || die "GITEA_TOKEN is empty (entry in .env missing)"

WORK=$(mktemp -d "${TMPDIR:-/tmp}/basic-issue.XXXXXX")
trap 'rm -rf "$WORK"' EXIT
REPO=$(gitea_repo_path)

# Resolve label names to IDs
LABEL_IDS='[]'
if [ ${#LABELS[@]} -gt 0 ]; then
	gitea_api GET "$REPO/labels?limit=50" >"$WORK/labels.json" </dev/null || die "Label list not readable"
	for label in "${LABELS[@]}"; do
		id=$(jq -r --arg n "$label" 'first(.[] | select(.name == $n) | .id) // empty' "$WORK/labels.json")
		printf '%s' "$id" | grep -Eq '^[0-9]+$' || die "Label '$label' does not exist (bin/gitea-bootstrap.sh creates it)"
		LABEL_IDS=$(printf '%s' "$LABEL_IDS" | jq -c --argjson id "$id" 'if index($id) then . else . + [$id] end')
	done
fi

# Resolve the milestone title to its ID
MILESTONE_ID=0
if [ -n "$MILESTONE" ]; then
	gitea_api GET "$REPO/milestones?state=open&limit=50" >"$WORK/milestones.json" </dev/null || die "Milestone list not readable"
	MILESTONE_ID=$(jq -r --arg n "$MILESTONE" 'first(.[] | select(.title == $n) | .id) // empty' "$WORK/milestones.json")
	printf '%s' "$MILESTONE_ID" | grep -Eq '^[0-9]+$' || die "Milestone '$MILESTONE' does not exist or is closed"
fi

jq -n --arg title "$TITLE" --rawfile body "$FILE" --argjson labels "$LABEL_IDS" --argjson milestone "$MILESTONE_ID" \
	'{title: $title, body: $body, labels: $labels} + (if $milestone > 0 then {milestone: $milestone} else {} end)' >"$WORK/issue.json"

gitea_api POST "$REPO/issues" "$WORK/issue.json" >"$WORK/response.json" </dev/null || die "Issue could not be created"

NUMBER=$(jq -r '.number // empty' "$WORK/response.json")
URL=$(jq -r '.html_url // empty' "$WORK/response.json" | tr -d '\000-\037')
printf '%s' "$NUMBER" | grep -Eq '^[0-9]+$' || die "API response contains no issue number"
printf '#%s %s\n' "$NUMBER" "$URL"
