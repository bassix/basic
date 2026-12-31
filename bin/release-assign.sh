#!/bin/bash
# Preview completed issues for a release milestone at branch cut; only --apply writes to Gitea (#1554).
# Uses current local tags and origin/develop, never fetches. See docs/release.md.
#
# The borders are the cuts, not the tags (#2611): a tag follows its cut hours later, a hotfix tag days later, and what was closed in
# between would be in no release. An issue belongs to this release when it was closed after the last cut, unless it was closed after this
# cut and a later commit names it; then it belongs to the next one, which finds it by the same rule. What the last release or its hotfixes
# took already keeps that milestone, unless only the commits of this release name it.
set -eu
# shellcheck source=lib/common.sh
. "$(dirname "$0")/lib/common.sh"

USAGE='Usage: bin/release-assign.sh <vX.Y.0> [--apply]'
VERSION=${1:-}
VERSION_RE='^v[0-9]+\.[0-9]+\.0$'
[[ $VERSION =~ $VERSION_RE ]] || die "$USAGE"
APPLY=0
case $# in
1) ;;
2) [ "$2" = --apply ] || die "$USAGE"; APPLY=1 ;;
*) die "$USAGE" ;;
esac
require_cmd git jq

# creatordate is the tagger date of annotated tags, or the commit date of lightweight tags.
TAGS=$(git -C "$BASIC_ROOT" for-each-ref --merged=HEAD --sort=-creatordate \
	--format='%(refname:strip=2) %(creatordate:unix)' refs/tags) || die 'Local tags not readable'
LAST=$(printf '%s\n' "$TAGS" | awk '$1 ~ /^v[0-9]+\.[0-9]+\.[0-9]+$/ { print; exit }')
[ -n "$LAST" ] || die 'No reachable stable vX.Y.Z tag; update local tags before assigning issues'
TAG=${LAST%% *}
RELEASED=$(printf '%s\n' "$TAGS" | awk '$1 ~ /^v[0-9]+\.[0-9]+\.[0-9]+$/ { print $1 }' | jq -Rnc '[inputs]') || die 'Local tags cannot be processed'

# named <range>: the numbers that the subjects of these commits name, as a JSON list. A merge commit repeats what it brings in.
named() {
	local subjects
	subjects=$(git -C "$BASIC_ROOT" log --no-merges --format=%s "$1") || return 1
	{ printf '%s\n' "$subjects" | grep -oE '#[0-9]+' || true; } | tr -d '#' | jq -sc unique
}
# The first commit of develop that the last release does not hold; the commit before it is the last cut.
FIRST=$(git -C "$BASIC_ROOT" rev-list --first-parent --reverse "$TAG..HEAD") || die "The commits since $TAG are not readable"
FIRST=${FIRST%%$'\n'*}
[ -n "$FIRST" ] || die "No commit since $TAG; nothing enters $VERSION"
SINCE=$(git -C "$BASIC_ROOT" log -1 --format=%ct "$FIRST^") || die "The cut of $TAG is not readable"
CUT=$(git -C "$BASIC_ROOT" merge-base HEAD refs/remotes/origin/develop) && CUT=$(git -C "$BASIC_ROOT" log -1 --format=%ct "$CUT") ||
	die 'origin/develop not readable; run git fetch origin first'
ENTERING=$(named "$TAG..HEAD") && SHIPPED=$(named "$TAG") || die 'The commits of the release cannot be read'
REPO=$(gitea_repo_path)
MILESTONES=$(gitea_list "$REPO/milestones?state=all") || die 'Milestones not readable'
MILESTONE=$(printf '%s' "$MILESTONES" | jq -er --arg v "$VERSION" \
	'[.[] | select(.title == $v)] | if length == 1 then .[0].id else empty end | select(type == "number" and . > 0 and floor == .)') ||
	die "Milestone $VERSION missing or ambiguous; create it before assigning issues"
ISSUES=$(gitea_list "$REPO/issues?state=closed&type=issues") || die 'Closed issues not readable'
SELECTED=$(printf '%s' "$ISSUES" | jq -ce --argjson since "$SINCE" --argjson released "$RELEASED" --argjson entering "$ENTERING" --argjson shipped "$SHIPPED" '
	# Gitea timestamps may use Z or an offset, with optional fractional seconds.
	def epoch:
		(capture("^(?<date>[0-9-]+T[0-9:]+)(?:\\.(?<fraction>[0-9]+))?(?<zone>Z|[+-][0-9]{2}:[0-9]{2})$")
		 // error("Invalid closed_at timestamp")) as $t
		| ($t.date + "Z" | fromdateiso8601) + ("0." + ($t.fraction // "0") | tonumber) -
		  (if $t.zone == "Z" then 0 else
		    (($t.zone[1:3] | tonumber) * 3600 + ($t.zone[4:6] | tonumber) * 60) *
		    (if $t.zone[0:1] == "+" then 1 else -1 end) end);
	[.[] | select(.state == "closed" and .pull_request == null and .closed_at != null)
	 | .closed = (.closed_at | epoch) | select(.closed > $since)
	 | select((.milestone.title // "" | IN($released[]) | not) or (.number | IN($entering[]) and (IN($shipped[]) | not)))] | sort_by(.number)
') || die 'Closed issue response cannot be processed'
LATER=$(named HEAD..refs/remotes/origin/develop) || die 'The commits after the cut are not readable'
NEXT=$(printf '%s' "$SELECTED" | jq -c --argjson later "$LATER" --argjson cut "$CUT" 'map(select(.closed > $cut and (.number | IN($later[]))) | .number)') &&
	SELECTED=$(printf '%s' "$SELECTED" | jq -c --argjson next "$NEXT" 'map(select(.number | IN($next[]) | not))') &&
	NEXT=$(printf '%s' "$NEXT" | jq -r 'map("#\(.)") | join(", ")') || die 'Commits after the cut cannot be compared'
info "Release $VERSION: issues closed after $TAG was cut (epoch $SINCE)"
[ -z "$NEXT" ] || info "Left for the next release, because they were closed after the cut and a later commit names them: $NEXT"
printf '%s' "$SELECTED" | jq -r '.[] | "#\(.number)\t\(.title | @json)"'
[ "$APPLY" = 1 ] || { info 'Preview only; pass --apply to assign the milestone'; exit 0; }

WORK=$(mktemp -d "${TMPDIR:-/tmp}/basic-release-assign.XXXXXX")
trap 'rm -rf "$WORK"' EXIT
jq -n --argjson m "$MILESTONE" '{milestone: $m}' >"$WORK/milestone.json"
NUMBERS=$(printf '%s' "$SELECTED" | jq -r --argjson m "$MILESTONE" '
	[.[] | select(.milestone.id != $m) | .number]
	| if all(.[]; type == "number" and . > 0 and floor == .) then .[] else error("Invalid issue number") end
') || die 'Invalid issue numbers in API response'
for number in $NUMBERS; do
	gitea_api PATCH "$REPO/issues/$number" "$WORK/milestone.json" >/dev/null || die "Milestone assignment failed for issue #$number"
	info "Assigned #$number to $VERSION"
done
