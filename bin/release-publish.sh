#!/bin/bash
# Gitea release for a version tag (R-14-12 in plan/10-foundation/14-pipeline.md); called by release.yml after the stage deploy.
# Usage: bin/release-publish.sh <vX.Y.Z> <sha>
# The release body is the CHANGELOG.md section of the version (heading `## [X.Y.Z]`, `## vX.Y.Z` or `## [vX.Y.Z]`, up to
# the next `## ` heading), read from the git object of <sha>, not from the working tree. An empty section is refused.
# The release is created with draft=false and prerelease=false: Gitea shows the newest such release as "latest"
# (there is no separate latest flag in the API). A published release that already exists for the tag is left alone (exit 0); an existing draft or prerelease is an error (exit 1).
# Environment: GITEA_URL, GITEA_OWNER, GITEA_REPO, GITEA_TOKEN (write access to releases).
set -u

# shellcheck source=lib/common.sh
. "$(dirname "$0")/lib/common.sh"

USAGE='Usage: bin/release-publish.sh <vX.Y.Z> <sha>'
[ $# -eq 2 ] || die "$USAGE"
VERSION=$1
SHA=$2
VERSION_RE='^v[0-9]+\.[0-9]+\.[0-9]+$'
SHA_RE='^[0-9a-f]{40}$'
[[ $VERSION =~ $VERSION_RE ]] || die "Version '$VERSION' is invalid (expected vX.Y.Z, e.g. v0.1.0)"
[[ $SHA =~ $SHA_RE ]] || die "SHA '$SHA' is invalid (expected 40 lower-case hex characters)"
require_cmd jq curl git

REPO=$(gitea_repo_path)
TAG_SHA=$(git -C "$BASIC_ROOT" rev-parse -q --verify "refs/tags/$VERSION^{commit}" 2>/dev/null || true)
if [ -n "$TAG_SHA" ] && [ "$TAG_SHA" != "$SHA" ]; then
	die "Tag $VERSION points to $TAG_SHA, not to $SHA"
fi

if EXISTING=$(gitea_api GET "$REPO/releases/tags/$VERSION" 2>/dev/null); then
	# A draft or prerelease is not a published release: the rerun must not report success for it.
	[ "$(printf '%s' "$EXISTING" | jq -r '(.draft // false) or (.prerelease // false)')" = false ] ||
		die "Release $VERSION exists but is a draft or prerelease; publish or replace it by hand (it is not the latest release)"
	info "Release $VERSION already exists; nothing to do"
	exit 0
fi

CHANGELOG=$(git -C "$BASIC_ROOT" show "$SHA:CHANGELOG.md" 2>/dev/null) || die "CHANGELOG.md missing in commit ${SHA:0:12}"
SECTION=$(printf '%s\n' "$CHANGELOG" | HEADING_RE=$(changelog_heading_re "${VERSION#v}") awk '
	BEGIN { re = ENVIRON["HEADING_RE"] }
	/^## / { if (on) exit; if ($0 ~ re) { on = 1; next } }
	on { lines[++n] = $0 }
	END {
		# Trim leading and trailing blank lines.
		first = 1
		while (first <= n && lines[first] !~ /[^[:space:]]/) first++
		while (n >= first && lines[n] !~ /[^[:space:]]/) n--
		for (i = first; i <= n; i++) print lines[i]
	}')
[ -n "$SECTION" ] || die "CHANGELOG.md has no non-empty section for ${VERSION#v} in commit ${SHA:0:12} (heading '## [${VERSION#v}]', '## $VERSION' or '## [$VERSION]')"

payload=$(mktemp "${TMPDIR:-/tmp}/basic-release.XXXXXX")
trap 'rm -f "$payload"' EXIT
jq -n --arg tag "$VERSION" --arg sha "$SHA" --arg body "$SECTION" \
	'{tag_name: $tag, target_commitish: $sha, name: $tag, body: $body, draft: false, prerelease: false}' >"$payload"
response=$(gitea_api POST "$REPO/releases" "$payload") || die "Release $VERSION could not be created: $(printf '%s' "$response" | head -c 300)"
info "Release $VERSION created (newest non-prerelease release, shown as latest): $(printf '%s' "$response" | jq -r '.html_url // ""')"
