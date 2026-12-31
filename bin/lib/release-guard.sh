# shellcheck shell=bash
# Release guard (#610): a release is finished only when its Gitea release exists. Source after lib/common.sh.
# require_published_releases <ref> [excluded-tag] lists every vX.Y.Z tag reachable from <ref> (except the excluded
# one, the tag a running release.yml is publishing right now) and asks Gitea for /releases/tags/<tag> per tag (the
# release list is paginated, a per-tag lookup is not). A missing release, a draft and a prerelease are unpublished.
# It prints the tags with the backfill command bin/release-publish.sh <tag> <sha> and returns 1 if any is unpublished.
require_published_releases() {
	local ref=$1 skip=${2:-} repo tag sha body bad=0 tags remote
	repo=$(gitea_repo_path)
	# Local tags reachable from <ref> as "<tag> <commit>" lines.
	tags=$(git -C "$BASIC_ROOT" tag --merged "$ref" --list 'v[0-9]*.[0-9]*.[0-9]*' | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' |
		while IFS= read -r tag; do printf '%s %s\n' "$tag" "$(git -C "$BASIC_ROOT" rev-parse --verify "refs/tags/$tag^{commit}")"; done)
	# A tag pushed from another checkout counts too: read the remote's tags without fetching them (the checkout keeps
	# its own tags), and refuse if the remote cannot be read.
	if git -C "$BASIC_ROOT" remote get-url origin >/dev/null 2>&1; then
		remote=$(git -C "$BASIC_ROOT" ls-remote --tags origin 'refs/tags/v*' 2>/dev/null) || {
			printf 'ERROR: the tags of origin cannot be read; release guard refuses\n' >&2
			return 1
		}
		tags=$(printf '%s\n%s\n' "$tags" "$(printf '%s\n' "$remote" | awk '
			{ name = $2; sub("^refs/tags/", "", name); peeled = sub("\\^\\{\\}$", "", name)
			  if (name !~ /^v[0-9]+\.[0-9]+\.[0-9]+$/) next
			  if (peeled || !(name in sha)) sha[name] = $1 }
			END { for (n in sha) print n, sha[n] }' |
			while read -r tag sha; do
				git -C "$BASIC_ROOT" merge-base --is-ancestor "$sha" "$ref" 2>/dev/null && printf '%s %s\n' "$tag" "$sha"
			done)" | sort -u -k1,1)
	fi
	while read -r tag sha; do
		[ -n "$tag" ] && [ "$tag" != "$skip" ] || continue
		if body=$(gitea_api GET "$repo/releases/tags/$tag" 2>/dev/null) &&
			[ "$(printf '%s' "$body" | jq -r '((.draft // false) or (.prerelease // false)) | not')" = true ]; then
			continue
		fi
		[ "$bad" = 1 ] || printf 'ERROR: tags reachable from %s have no published Gitea release (missing, draft or prerelease):\n' "$ref" >&2
		bad=1
		printf '  %s: bin/release-publish.sh %s %s\n' "$tag" "$tag" "$sha" >&2
	done <<<"$tags"
	[ "$bad" = 0 ]
}
