#!/bin/bash
# Release in one step (R-10-21 in plan/10-foundation/10-tooling.md; flow in plan/00-way-of-working.md, section "Release").
# Usage: bin/release.sh <vX.Y.Z> [--dry-run]
# Sets the annotated tag vX.Y.Z on origin/main and pushes it. There is no rebuild and no release here: release.yml
# (R-14-12) builds the images, rolls out to stage and creates the Gitea release on the tag push.
# The checks run against the SHA that receives the tag, i.e. origin/main after `git fetch`; all of them are reported
# before the script gives up:
#   (a) the local main equals origin/main (pull first),
#   (b) apart from the open release issue (title starts with "Release vX.Y.0") no issue of milestone vX.Y.0 is open;
#       open decisions (type:decision) and lessons (type:lesson) block as well. The release issue may already be
#       closed (patch releases of the same milestone), but at least one must exist and at most one may be open,
#   (c) CHANGELOG.md has the dated heading `## [X.Y.Z] - YYYY-MM-DD` (not "Unreleased"),
#   (d) the test definition docs/qa/vX.Y.0.md exists,
#   (e) the tag vX.Y.Z exists neither locally nor on the remote,
#   (f) every vX.Y.Z tag reachable from origin/main has a published Gitea release (bin/lib/release-guard.sh, #610),
#   (g) minor releases vX.Y.0 only: plan/README.md on the tagged commit marks vX.Y.0 as `released` and at most one other
#       row as `active`, so the release branch carries the table update and the control room never sees a gap (#1286).
# --dry-run runs the checks and prints the two git commands instead of running them; nothing is tagged or pushed.
# Output on success on stdout: `<tag> <sha>` (dry run: the two git commands). Messages go to stderr.
# Environment: GITEA_URL, GITEA_OWNER, GITEA_REPO, GITEA_TOKEN (read access to the issues).
set -u

# shellcheck source=lib/common.sh
. "$(dirname "$0")/lib/common.sh"
# shellcheck source=lib/release-guard.sh
. "$(dirname "$0")/lib/release-guard.sh"

USAGE='Usage: bin/release.sh <vX.Y.Z> [--dry-run]'
DRY_RUN=0
VERSION=''
for arg in "$@"; do
	case "$arg" in
	--dry-run) DRY_RUN=1 ;;
	-*) die "unknown option '$arg'. $USAGE" ;;
	*)
		[ -z "$VERSION" ] || die "too many arguments. $USAGE"
		VERSION=$arg
		;;
	esac
done
[ -n "$VERSION" ] || die "Version missing. $USAGE"

VERSION_RE='^v[0-9]+\.[0-9]+\.[0-9]+$'
[[ $VERSION =~ $VERSION_RE ]] || die "Version '$VERSION' is invalid (expected vX.Y.Z, e.g. v0.1.0)"

require_cmd jq curl git

NUMBER="${VERSION#v}"
MILESTONE="${VERSION%.*}.0"
RELEASE_TITLE="Release $MILESTONE"
REPO=$(gitea_repo_path)
FAILED=0

# part_failed <message> reports a failed check and lets the remaining checks run.
part_failed() {
	printf 'ERROR: %s\n' "$*" >&2
	FAILED=1
}

# list_issues <query> prints all hits as a JSON array (paged, 50 per page; more than 20 pages is an error).
list_issues() {
	local query=$1 page=1 chunk n all='[]'
	while :; do
		chunk=$(gitea_api GET "$REPO/issues?$query&limit=50&page=$page") ||
			die "Issues of milestone $MILESTONE not readable (check Gitea API, token and permissions)"
		n=$(printf '%s' "$chunk" | jq -r 'if type == "array" then length else "x" end' 2>/dev/null) || n=x
		case $n in '' | *[!0-9]*) die "unexpected response from the Gitea API while reading the issues" ;; esac
		all=$(printf '%s\n%s' "$all" "$chunk" | jq -s -c 'add') || die "Issue response cannot be processed"
		[ "$n" -lt 50 ] && break
		page=$((page + 1))
		[ "$page" -le 20 ] || die "more than 1000 open issues in milestone $MILESTONE, check aborted"
	done
	printf '%s' "$all"
}

git -C "$BASIC_ROOT" fetch --quiet --no-tags origin "+refs/heads/main:refs/remotes/origin/main" ||
	die "git fetch origin main failed (remote reachable?)"
SHA=$(git -C "$BASIC_ROOT" rev-parse --verify "refs/remotes/origin/main^{commit}") || die "origin/main cannot be determined"
SHA_RE='^[0-9a-f]{40}$'
[[ $SHA =~ $SHA_RE ]] || die "SHA of origin/main is invalid"
SHORT=${SHA:0:12}
info "Release $VERSION on origin/main ($SHORT)"

# (a) Local main equals origin/main
LOCAL=$(git -C "$BASIC_ROOT" rev-parse --verify -q "refs/heads/main^{commit}") || LOCAL=''
if [ "$LOCAL" = "$SHA" ]; then
	info "ok (a) local main equals origin/main"
elif [ -z "$LOCAL" ]; then
	part_failed "no local branch main (git switch main && git pull --ff-only)"
else
	part_failed "local main (${LOCAL:0:12}) differs from origin/main ($SHORT); update it first (git switch main && git pull --ff-only)"
fi

# (b) No open issue in the milestone except the release issue. The issues are read independently of their state: a
# release issue closed after the sprint review (docs/release.md) must not block the patch releases vX.Y.1, vX.Y.2, … of
# the same milestone.
ISSUES=$(list_issues "state=all&type=issues&milestones=$MILESTONE") || exit 1
# Release issue: title "Release vX.Y.0" or "Release vX.Y.0 <name>" (space, no colon), open or closed. At least one must
# exist, so that a mistyped milestone does not look like an empty one. At most one may be open; only that one is
# exempt. Another open issue with a similar title, such as "Release vX.Y.0: …", blocks like any other.
REL_RE="^$(printf '%s' "$RELEASE_TITLE" | sed 's/\./\\./g')( |\$)"
RELEASE_COUNT=$(printf '%s' "$ISSUES" | jq -r --arg re "$REL_RE" '[.[] | select((.title // "") | test($re))] | length')
OPEN_RELEASES=$(printf '%s' "$ISSUES" | jq -r --arg re "$REL_RE" '[.[] | select(.state == "open" and ((.title // "") | test($re))) | .number] | map(tostring) | join(" ")')
case "$OPEN_RELEASES" in
*' '*) part_failed "release issue ambiguous: open issues $OPEN_RELEASES carry the title \"$RELEASE_TITLE …\"" ;;
*)
	if [ "$RELEASE_COUNT" = 0 ]; then
		part_failed "release issue missing: no issue \"$RELEASE_TITLE …\" (open or closed) in milestone $MILESTONE"
	else
		OPEN=$(printf '%s' "$ISSUES" | jq -r --arg rel "$OPEN_RELEASES" '
			.[]
			| select(.state == "open" and (.number | tostring) != $rel)
			| "  #\(.number) \(.title // "" | tojson)"')
		if [ -n "$OPEN" ]; then
			info "Open issues in milestone $MILESTONE:"
			info "$OPEN"
			part_failed "milestone $MILESTONE has open issues besides the release issue"
		else
			info "ok (b) milestone $MILESTONE has no open issue besides the release issue${OPEN_RELEASES:+ #$OPEN_RELEASES}"
		fi
	fi
	;;
esac

# (c) CHANGELOG section and (d) test definition, in the state that receives the tag
if ! git -C "$BASIC_ROOT" cat-file -e "$SHA:CHANGELOG.md" 2>/dev/null; then
	part_failed "CHANGELOG.md missing on origin/main ($SHORT)"
else
	NUMBER_RE=$(printf '%s' "$NUMBER" | sed 's/\./[.]/g')
	DATED_RE="^## \\[$NUMBER_RE\\] - [0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])\$"
	ANY_RE="^## \\[$NUMBER_RE\\]"
	CHANGELOG=$(git -C "$BASIC_ROOT" show "$SHA:CHANGELOG.md") || die "CHANGELOG.md of origin/main cannot be read"
	if printf '%s\n' "$CHANGELOG" | grep -Eq "$DATED_RE"; then
		info "ok (c) CHANGELOG.md has a dated section for $NUMBER"
	elif printf '%s\n' "$CHANGELOG" | grep -Eq "$ANY_RE"; then
		part_failed "CHANGELOG.md section for $NUMBER on origin/main is not dated (expected heading '## [$NUMBER] - YYYY-MM-DD', not \"Unreleased\")"
	else
		part_failed "CHANGELOG.md has no section for $NUMBER on origin/main (expected heading '## [$NUMBER] - YYYY-MM-DD')"
	fi
fi
if git -C "$BASIC_ROOT" cat-file -e "$SHA:docs/qa/$MILESTONE.md" 2>/dev/null; then
	info "ok (d) test definition docs/qa/$MILESTONE.md exists"
else
	part_failed "test definition docs/qa/$MILESTONE.md missing on origin/main ($SHORT)"
fi

# (e) The tag is new; nothing is overwritten
if git -C "$BASIC_ROOT" rev-parse -q --verify "refs/tags/$VERSION" >/dev/null; then
	part_failed "tag $VERSION already exists locally; nothing is overwritten"
else
	REMOTE_TAG=$(git -C "$BASIC_ROOT" ls-remote --tags origin "refs/tags/$VERSION") || die "git ls-remote origin failed"
	if [ -n "$REMOTE_TAG" ]; then
		part_failed "tag $VERSION already exists on the remote; nothing is overwritten"
	else
		info "ok (e) tag $VERSION does not exist yet"
	fi
fi

# (f) No earlier release is left half finished
if require_published_releases refs/remotes/origin/main; then
	info "ok (f) every reachable release tag has a published Gitea release"
else
	part_failed "unpublished release tags (backfill them first, see above)"
fi

# (g) The release table is updated by the release itself (minor releases)
if [ "${NUMBER##*.}" = 0 ]; then
	if ! PLAN=$(git -C "$BASIC_ROOT" show "$SHA:plan/README.md" 2>/dev/null); then
		part_failed "plan/README.md missing on origin/main ($SHORT)"
	else
		ROW_RE="^[|] $(printf '%s' "$VERSION" | sed 's/\./[.]/g') [|]"
		ROW=$(printf '%s\n' "$PLAN" | grep -E "$ROW_RE" | head -n 1)
		ACTIVE_OTHER=$(printf '%s\n' "$PLAN" | grep -E '^\| v[0-9]+\.[0-9]+\.[0-9]+ \|.*\| active \|[[:space:]]*$' | grep -Evc "$ROW_RE")
		if [ -z "$ROW" ]; then
			part_failed "plan/README.md has no release table row for $VERSION; the release PR must update the table"
		elif ! printf '%s' "$ROW" | grep -Eq '\| released \|[[:space:]]*$'; then
			part_failed "plan/README.md does not mark $VERSION as released; the release PR must update the table before the merge"
		elif [ "$ACTIVE_OTHER" -gt 1 ]; then
			part_failed "plan/README.md marks $ACTIVE_OTHER other releases as active (at most one next release may be active)"
		else
			info "ok (g) plan/README.md marks $VERSION released, $ACTIVE_OTHER other release active"
		fi
	fi
fi

[ "$FAILED" = 0 ] || die "checks failed, no tag $VERSION set"

if [ "$DRY_RUN" = 1 ]; then
	info "Dry run: nothing is tagged or pushed. Would run:"
	printf 'git tag -a %s -m "Release %s" %s\n' "$VERSION" "$VERSION" "$SHA"
	printf 'git push origin refs/tags/%s\n' "$VERSION"
	exit 0
fi

git -C "$BASIC_ROOT" tag -a "$VERSION" -m "Release $VERSION" "$SHA" || die "tag $VERSION could not be set (git identity configured?)"
# If the push fails, the local tag is removed so that no
# half state remains.
if ! git -C "$BASIC_ROOT" push --quiet origin "refs/tags/$VERSION"; then
	git -C "$BASIC_ROOT" tag -d "$VERSION" >/dev/null 2>&1
	die "push of $VERSION failed (write permission missing, or the tag was pushed meanwhile); local tag removed"
fi
info "Tag $VERSION set on origin/main ($SHORT) and pushed; release.yml builds, rolls out to stage and publishes the release"
printf '%s %s\n' "$VERSION" "$SHA"
