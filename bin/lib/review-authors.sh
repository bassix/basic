# shellcheck shell=bash
# Author check of formal reviews (#463), with explicit MCR and verified merge-history exceptions. Requires common.sh and
# review-rounds.sh (reviewer_list, REVIEWER_TOKEN_VAR of the reviewer).
#
# A commit counts as written by a model when
#   - its author or committer name, email or Gitea login contains the bot login (`codex-bot`, `claude-bot`, `agy-bot`), or
#   - its message has a trailer line `Co-Authored-By: ... <word> ...` (`Codex`, `Claude`, `agy`, case-insensitive).
# Codex-developed work is committed by the driving lead as codex-bot (git -c user.name=codex-bot) with the trailer
# `Co-Authored-By: Codex <noreply@openai.com>` and pushed with GITEA_TOKEN_CODEX; the lead does not add a Claude trailer to it.

# author_hits <commits-json-file> <bot-login> <trailer-word> prints the short SHAs of the matching commits.
author_hits() {
	jq -r --arg login "$2" --arg word "$3" '
		.[] | select(
			([.commit.author.name, .commit.author.email, .commit.committer.name, .commit.committer.email, .author.login, .committer.login]
				| map((. // "") | ascii_downcase) | any(contains($login) or ($login == "agy-bot" and test("\\bagy\\b"))))
			or ((.commit.message // "") | test("(^|\n)[ \t]*co-authored-by:[^\n]*" + $word; "i"))) | .sha[0:8]' "$1"
}

# Verified merge exceptions pass only new work and an empty opener.
source_model() {
	local file=$1 opener=$2 model login hits word found=unknown
	for model in codex claude agy; do
		word=$model
		case "$model" in
		codex) login=${3:-codex-bot} ;;
		claude) login=${4:-claude-bot} ;;
		agy) login=agy-bot; word='\bagy\b' ;;
		esac
		hits=$(author_hits "$file" "$login" "$word") || return 1
		[ -n "$hits" ] || [ "$opener" = "$login" ] || continue
		[ "$found" = unknown ] || { echo mixed; return; }
		found=$model
	done
	echo "$found"
}

primary_reviewer() {
	case "$1" in
	codex) echo claude ;;
	agy | claude | unknown) echo codex ;;
	*) return 5 ;;
	esac
}

# Select the latest formal verdict per reviewer. On agy work a current objection
# from either route takes precedence over an approval from the other.
merge_verdict() {
	jq -c --arg first "$1" --arg second "$2" --arg head "$3" '
		[.[] | select((.user.login == $first or .user.login == $second)
			and (.state == "APPROVED" or .state == "REQUEST_CHANGES"))]
		| group_by(.user.login) | map(max_by(.id // 0))
		| if $first != $second then
			map(select(.commit_id == $head and .dismissed != true and .stale != true))
		  else . end
		| max_by([.state == "REQUEST_CHANGES", .id // 0]) // empty'
}

# Always use the full snapshot, without the merge-history exceptions.
agy_eligible() {
	local directory=$1 head=$2 opener model
	opener=$(jq -er --arg s "$head" 'select(.state == "open" and .base.ref == "develop"
		and .head.sha == $s and (.head.ref | test("^(feature|fix)/[^/]+$")))
		| .user.login | strings | ascii_downcase | select(length > 0)' "$directory/pr.json") || return 1
	commits_valid "$directory/commits.json" || return 1
	# Historical Gemini and Antigravity signatures affect only agy's independence.
	jq -e 'all(.[]; .commit.message | test("(^|\n)[ \t]*co-authored-by:[^\n]*\\b(gemini|antigravity)\\b"; "i") | not)' \
		"$directory/commits.json" >/dev/null || return 1
	model=$(source_model "$directory/commits.json" "$opener") || return 1
	case "$model" in
	codex | claude) return 0 ;;
	*)
		echo "agy cannot establish independence unless the source model is Codex or Claude, so ask Codex or Claude to review instead." >&2
		return 1
		;;
	esac
}

# The snapshot uses --no-renames (both paths). Also check explicit rename records.
agy_paths_clear() {
	jq -se --slurpfile rules "$BASIC_ROOT/bin/lib/agy-sensitive.json" '
		($rules | length == 1) and ($rules[0] | keys == ["access","checks","deployment","personal","recovery","review"])
		and all($rules[0][]; type == "string" and test("\\S"))
		and length == 1 and (.[0] | type == "array" and length > 0 and all(.[];
			type == "object" and
			([.filename] + (if has("previous_filename") or .status == "renamed" then [.previous_filename] else [] end)
			 | all(.[]; type == "string" and test("\\S") and
				(. as $path | all($rules[0][]; . as $pattern | $path | test($pattern; "i") | not))))))' "$1" >/dev/null 2>&1
}

# A login override cannot grant agy rights through a different wrapper.
refuse_agy_actor() {
	case "$1" in [Aa][Gg][Yy]-[Bb][Oo][Tt]) die_with 5 'agy-bot cannot review or merge through this route' ;; esac
}

verify_review_identity() {
	refuse_agy_actor "$REVIEWER_LOGIN"
	reviewer_api GET /user | jq -e --arg u "$REVIEWER_LOGIN" '.login == $u and .is_admin == false' >/dev/null ||
		die_with 5 "Review token must belong to non-admin $REVIEWER_LOGIN"
}

# commits_valid <commits-json-file> succeeds only for a non-empty array whose every commit names sha, author, committer
# (name and email) and message as strings; anything else is no evidence about the author.
commits_valid() {
	jq -e 'type == "array" and length > 0 and all(.[]; type == "object" and (.sha | type == "string")
		and all(.commit.author.name, .commit.author.email, .commit.committer.name, .commit.committer.email, .commit.message; type == "string"))' "$1" >/dev/null 2>&1
}

# Policy #1639 applies only to a Codex opener and an entirely Codex-authored
# source set, without narrowing inherited history through a merge exception.
codex_session_source() {
	jq -e '.base.ref == "develop" and .user.login == "codex-bot"' "$1" >/dev/null || return 1
	commits_valid "$2" || return 1
	[ "$(source_model "$2" codex-bot)" = codex ] || return 1
	[ "$(author_hits "$2" codex-bot codex | wc -l | tr -d ' ')" = "$(jq length "$2")" ]
}

# Candidates must pass backmerge_evidence, never fall through to normal approval.
backmerge_candidate() {
	printf '%s' "$1" | jq -e '(.head.ref // "") | startswith("chore/") and contains("-backmerge-v")' >/dev/null
}

# The title of a merge into main, written by bin/pr-merge.sh and read by backmerge_evidence (#2611). Older merges also name the target.
MAIN_MERGE_TITLE="^Merge branch '(release|hotfix)/[^']+'( into main)?( \\(#[0-9]+\\))?\$"

# main_merge_title <head branch>: that title; 1 when the branch is neither a release nor a hotfix branch.
main_merge_title() {
	printf '%s' "$1" | jq -Rse 'test("^(release/v[0-9]+\\.[0-9]+\\.[0-9]+|hotfix/[0-9]+-[A-Za-z0-9][A-Za-z0-9._-]*)$")' >/dev/null || return 1
	printf "Merge branch '%s'\n" "$1"
}

# release_tagged <commit>: a release tag vX.Y.Z of origin stands on exactly this commit. bin/release.sh sets it after the complete gate on
# that commit. The server is asked, because a local tag proves nothing, and only an annotated tag counts, as bin/release.sh sets it.
release_tagged() {
	local tags
	tags=$(git -C "$BASIC_ROOT" ls-remote --tags origin 'refs/tags/v*' 2>/dev/null) || return 1
	printf '%s\n' "$tags" | awk -v commit="$1" '
		$1 == commit && sub(/\^[{][}]$/, "", $2) && $2 ~ /^refs\/tags\/v[0-9]+[.][0-9]+[.][0-9]+$/ { found = 1 }
		END { exit !found }'
}

# Each fetch owns its ref, even when two reviews of the same PR start together.
# Scope cleanup to this subshell so the wrapper keeps its own EXIT trap.
verify_review_head() (
	local pr=$1 expected=$2 ref actual
	case "$pr" in '' | *[!0-9]*) return 1 ;; esac
	ref="refs/reviews/$pr/$$-$RANDOM-$RANDOM"
	trap 'git -C "$BASIC_ROOT" update-ref -d "$ref"' EXIT
	git -C "$BASIC_ROOT" fetch -q --no-tags --no-write-fetch-head origin "refs/pull/$pr/head:$ref" || return 1
	actual=$(git -C "$BASIC_ROOT" show-ref --verify --hash "$ref") || return 1
	[ "$actual" = "$expected" ]
)

# backmerge_evidence <pr> <pr-json> <commits-json-file> <directory> (#743/#1452).
# Only a single new merge is verifiable; refuse subsequent commits rather than guessing their purpose.
# Fetch trusted origin refs, never trust the branch name or the API's commit list alone.
backmerge_evidence() (
	set -euo pipefail
	local pr=$1 pr_json=$2 file=$3 directory=$4 base branch head main develop parents incoming commit subject expected actual rc
	mkdir -p "$directory" || return 1
	commits_valid "$file" || return 1
	case "$pr" in '' | *[!0-9]*) return 1 ;; esac
	printf '%s' "$pr_json" | jq -e '
		.base.ref == "develop" and
		(.head.ref | test("^chore/[0-9]+-backmerge-v[0-9][A-Za-z0-9._-]*$")) and
		(.head.sha | test("^[0-9a-f]{40}$"))' >/dev/null 2>&1 || return 1
	branch=$(printf '%s' "$pr_json" | jq -r '.head.ref') || return 1
	head=$(printf '%s' "$pr_json" | jq -r '.head.sha') || return 1
	actual=$(git -C "$BASIC_ROOT" rev-parse --is-shallow-repository) || return 1
	[ "$actual" = false ] || return 1
	git -C "$BASIC_ROOT" check-ref-format "refs/heads/$branch" || return 1
	git -C "$BASIC_ROOT" fetch -q --no-tags origin \
		'+refs/heads/main:refs/remotes/origin/main' \
		'+refs/heads/develop:refs/remotes/origin/develop' 2>/dev/null || return 1
	verify_review_head "$pr" "$head" 2>/dev/null || return 1
	main=$(git -C "$BASIC_ROOT" rev-parse --verify refs/remotes/origin/main) || return 1
	develop=$(git -C "$BASIC_ROOT" rev-parse --verify refs/remotes/origin/develop) || return 1
	printf '%s' "$pr_json" | jq -e --arg d "$develop" '(.base.sha // $d) == $d' >/dev/null || return 1
	parents=$(git -C "$BASIC_ROOT" rev-list --parents -n 1 "$head") || return 1
	# Exactly one two-parent merge on the current develop tip, merging the current main tip.
	[ "$parents" = "$head $develop $main" ] || return 1
	incoming=$(git -C "$BASIC_ROOT" rev-list "$head" "^$develop" "^$main") || return 1
	[ "$incoming" = "$head" ] || return 1
	incoming=$(git -C "$BASIC_ROOT" rev-list --first-parent "$main" "^$develop") || return 1
	[ -n "$incoming" ] || return 1
	for commit in $incoming; do
		parents=$(git -C "$BASIC_ROOT" rev-list --parents -n 1 "$commit") || return 1
		# No direct main commits or octopus merges in the incoming first-parent history.
		[ "$(printf '%s\n' "$parents" | awk '{print NF}')" = 3 ] || return 1
		subject=$(git -C "$BASIC_ROOT" show -s --format=%s "$commit") || return 1
		printf '%s\n' "$subject" | grep -Eq "$MAIN_MERGE_TITLE" || release_tagged "$commit" || {
			info "main holds the merge ${commit:0:12} without the title of a release or hotfix and without a release tag: $subject"
			return 1
		}
	done
	# Exit 1 still supplies the automatic tree with conflict markers. NULs preserve arbitrary file names.
	rc=0
	git -C "$BASIC_ROOT" merge-tree --write-tree --name-only --no-messages -z "$develop" "$main" >"$directory/merge-tree" || rc=$?
	[ "$rc" -le 1 ] || return 1
	IFS= read -r -d '' expected <"$directory/merge-tree" || return 1
	git -C "$BASIC_ROOT" cat-file -e "$expected^{tree}" || return 1
	jq -Rs 'split("\u0000")[1:] | map(select(length > 0))' "$directory/merge-tree" >"$directory/conflicts.json" || return 1
	actual=$(git -C "$BASIC_ROOT" rev-parse --verify "$head^{tree}") || return 1
	git -C "$BASIC_ROOT" diff --no-ext-diff --no-textconv --no-renames --name-only -z "$expected" "$actual" >"$directory/changed" || return 1
	# Resolution edits are confined to the conflicted paths and to paths that main or develop changed since the merge-base
	# (semantic resolution edits, #1452); other existing files and new files are refused. Clean merges require the automatic tree.
	base=$(git -C "$BASIC_ROOT" merge-base "$develop" "$main") || return 1
	{
		git -C "$BASIC_ROOT" diff --no-ext-diff --no-textconv --no-renames --name-only -z "$base" "$main" || return 1
		git -C "$BASIC_ROOT" diff --no-ext-diff --no-textconv --no-renames --name-only -z "$base" "$develop" || return 1
	} >"$directory/touched" || return 1
	jq -Rs --slurpfile paths "$directory/conflicts.json" 'split("\u0000") | map(select(length > 0)) | . + $paths[0] | unique' "$directory/touched" >"$directory/allowed.json" || return 1
	jq -Rse --slurpfile allowed "$directory/allowed.json" 'split("\u0000") | map(select(length > 0)) |
		all(.[]; . as $p | $allowed[0] | index($p) != null)' "$directory/changed" >/dev/null || {
		info 'Back-merge resolution edits a file that is neither conflicted nor changed by main or develop, or adds a new file'
		return 1
	}
	jq -Rs --slurpfile paths "$directory/conflicts.json" 'split("\u0000") | map(select(length > 0)) | map(select(. as $p | $paths[0] | index($p) == null))' "$directory/changed" >"$directory/semantic.json" || return 1
	if [ "$rc" = 0 ]; then
		[ "$actual" = "$expected" ] || return 1
	fi
	# Require the complete API commit set to agree with the fetched graph as well.
	expected=$(git -C "$BASIC_ROOT" rev-list "$head" "^$develop" | LC_ALL=C sort) || return 1
	actual=$(jq -r '.[].sha' "$file" | LC_ALL=C sort) || return 1
	[ "$actual" = "$expected" ] || return 1
	jq --arg s "$head" --argjson clean "$rc" 'map(select(.sha == $s and $clean != 0))' "$file" >"$directory/authored.json" || return 1
	IFS= read -r -d '' expected <"$directory/merge-tree" || return 1
	git -C "$BASIC_ROOT" diff --no-ext-diff --no-textconv --no-renames --full-index "$expected" "$head^{tree}" >"$directory/resolution.diff" || return 1 # text only: the binary patches of regenerated references would exceed the reviewer prompt (#1452)
)

# Starter updates have their own author exception, never the CI-only back-merge approval route.
starter_update_candidate() {
	printf '%s' "$1" | jq -e '(.head.ref // "") | startswith("starter/update-")' >/dev/null
}

starter_tag_commit() {
	# Annotated tags advertise their commit as ^{}; lightweight tags advertise it directly.
	printf '%s\n' "$1" | awk -v ref="refs/tags/$2" '
		$2 == ref {direct=$1} $2 == ref "^{}" {peeled=$1}
		END {print (peeled != "" ? peeled : direct)}'
}

# Classify edits against this adoption alone. A conflict at one tag may be a manual edit at another.
starter_resolution() {
	local directory=$1 merge=$2 left=$3 right=$4 tag=$5 expected rc
	rc=0
	git -C "$BASIC_ROOT" merge-tree --write-tree --name-only --no-messages -z "$left" "$right" >"$directory/merge-tree" || rc=$?
	[ "$rc" -le 1 ] || return 1
	IFS= read -r -d '' expected <"$directory/merge-tree" || return 1
	git -C "$BASIC_ROOT" cat-file -e "$expected^{tree}" || return 1
	jq -Rs 'split("\u0000")[1:] | map(select(length > 0))' "$directory/merge-tree" >"$directory/merge-conflicts.json" || return 1
	git -C "$BASIC_ROOT" diff --no-ext-diff --no-textconv --no-renames --name-only -z "$expected" "$merge^{tree}" >"$directory/changed" || return 1
	jq -Rs --slurpfile paths "$directory/merge-conflicts.json" 'split("\u0000") | map(select(length > 0)) |
		map(select(. as $p | $paths[0] | index($p) == null))' "$directory/changed" >"$directory/merge-semantic.json" || return 1
	cat "$directory/merge-conflicts.json" >>"$directory/all-conflicts" || return 1
	cat "$directory/merge-semantic.json" >>"$directory/all-semantic" || return 1
	printf 'Adoption %s (%s)\n' "$tag" "$merge" >>"$directory/resolution.diff" || return 1
	jq -cs '{conflicts: .[0], semantic: .[1]}' "$directory/merge-conflicts.json" "$directory/merge-semantic.json" \
		>>"$directory/resolution.diff" || return 1
	git -C "$BASIC_ROOT" diff --no-ext-diff --no-textconv --no-renames --full-index "$expected" "$merge^{tree}" >>"$directory/resolution.diff" || return 1
}

# starter_update_evidence <pr> <pr-json> <commits-json-file> <directory> (#1995).
# Resolve the tag from the trusted checkout's upstream URL and require its commit on upstream main; never trust a local tag.
# The API commit set must match the fetched PR graph; only inherited tag history is removed from authorship.
starter_update_evidence() (
	set -euo pipefail
	local pr=$1 pr_json=$2 file=$3 directory=$4 branch head develop tag starter actual expected merge='' commit parents left right
	local source refs branch_tag earlier='' oldest='' original='' adoption
	mkdir -p "$directory" || return 1
	commits_valid "$file" || return 1
	case "$pr" in '' | *[!0-9]*) return 1 ;; esac
	printf '%s' "$pr_json" | jq -e '.base.ref == "develop" and
		(.head.ref | test("^starter/update-v[0-9]+\\.[0-9]+\\.[0-9]+\\z")) and
		(.head.sha | test("^[0-9a-f]{40}\\z"))' >/dev/null 2>&1 || return 1
	branch=$(printf '%s' "$pr_json" | jq -r .head.ref) || return 1
	head=$(printf '%s' "$pr_json" | jq -r .head.sha) || return 1
	branch_tag=${branch#starter/update-}
	[ "$(git -C "$BASIC_ROOT" rev-parse --is-shallow-repository)" = false ] || return 1
	git -C "$BASIC_ROOT" fetch -q --no-tags origin '+refs/heads/develop:refs/remotes/origin/develop' 2>/dev/null || return 1
	verify_review_head "$pr" "$head" 2>/dev/null || return 1
	develop=$(git -C "$BASIC_ROOT" rev-parse --verify refs/remotes/origin/develop) || return 1
	printf '%s' "$pr_json" | jq -e --arg d "$develop" '(.base.sha // $d) == $d' >/dev/null || return 1
	git -C "$BASIC_ROOT" show "$head:.starter.lock" >"$directory/lock.json" || return 1
	tag=$(jq -er '.upstreamTag | strings | select(test("^v[0-9]+\\.[0-9]+\\.[0-9]+\\z"))' "$directory/lock.json") || return 1
	if ! source=$(git -C "$BASIC_ROOT" remote get-url upstream 2>/dev/null) || [ -z "$source" ]; then
		info 'Starter update not verified: trusted upstream source is not configured'
		return 1
	fi
	if ! refs=$(GIT_TERMINAL_PROMPT=0 git -C "$BASIC_ROOT" ls-remote -- "$source" 'refs/tags/v*' 2>/dev/null); then
		info 'Starter update not verified: trusted starter source is unreachable'
		return 1
	fi
	starter=$(starter_tag_commit "$refs" "$tag") || return 1
	if ! printf '%s\n' "$starter" | grep -Eq '^[0-9a-f]{40}$'; then
		info "Starter update not verified: $tag is unavailable from the trusted starter source"
		return 1
	fi
	if ! GIT_TERMINAL_PROMPT=0 git -C "$BASIC_ROOT" fetch -q --no-tags "$source" \
		'+refs/heads/main:refs/remotes/upstream/main' 2>/dev/null; then
		info 'Starter update not verified: upstream main could not be fetched'
		return 1
	fi
	if ! git -C "$BASIC_ROOT" merge-base --is-ancestor "$starter" refs/remotes/upstream/main; then
		info "Starter update not verified: $tag commit is not reachable from upstream main"
		return 1
	fi
	jq -e --arg t "$tag" --arg s "$starter" '.upstreamTag == $t and
		(.upstreamCommit == null or .upstreamCommit == $s)' "$directory/lock.json" >/dev/null || return 1
	if [ "$branch_tag" != "$tag" ]; then
		earlier=$(starter_tag_commit "$refs" "$branch_tag") || return 1
		printf '%s\n' "$earlier" | grep -Eq '^[0-9a-f]{40}$' || return 1
		[ "$earlier" != "$starter" ] || return 1
		git -C "$BASIC_ROOT" merge-base --is-ancestor "$earlier" "$starter" || return 1
	fi
	expected=$(git -C "$BASIC_ROOT" rev-list "$head" "^$develop" | LC_ALL=C sort) || return 1
	actual=$(jq -r '.[].sha' "$file" | LC_ALL=C sort) || return 1
	[ "$actual" = "$expected" ] || return 1
	# The adoption must be on the PR's first-parent line, with the exact tag commit as its other parent.
	parents=$(git -C "$BASIC_ROOT" rev-list --reverse --first-parent --min-parents=2 "$head" "^$develop" "^$starter") || return 1
	: >"$directory/all-conflicts" || return 1
	: >"$directory/all-semantic" || return 1
	: >"$directory/resolution.diff" || return 1
	for commit in $parents; do
		if [ -z "$oldest" ]; then oldest=$commit; fi
		actual=$(git -C "$BASIC_ROOT" rev-list --parents -n 1 "$commit") || return 1
		read -r commit left right expected <<<"$actual"
		[ -z "$expected" ] || continue
		if [ "$right" = "$earlier" ]; then
			[ -z "$original" ] || return 1
			original=$commit
			adoption=$branch_tag
		elif [ "$right" = "$starter" ]; then
			[ -z "$merge" ] || return 1
			merge=$commit
			adoption=$tag
		else
			# Include intermediate releases even if the branch now bears the final name.
			# Use the trusted tag advertisement, never a name supplied by the merge.
			adoption=$(printf '%s\n' "$refs" | LC_ALL=C awk -v sha="$right" '
				$1 == sha && $2 ~ /^refs\/tags\/v[0-9]+\.[0-9]+\.[0-9]+(-test\.[0-9]+)?(\^\{\})?$/ && !found {
					sub(/^refs\/tags\//, "", $2); sub(/\^\{\}$/, "", $2); print $2; found=1
				}') || return 1
			# Only trusted releases have adoption evidence. An untagged parent cannot
			# identify a release. Its merge still counts as new work in authored.json.
			[ -n "$adoption" ] || continue
			git -C "$BASIC_ROOT" merge-base --is-ancestor "$right" "$starter" || {
				[ "$?" -eq 1 ] || return 1
				continue
			}
		fi
		starter_resolution "$directory" "$commit" "$left" "$right" "$adoption" || return 1
	done
	[ -n "$merge" ] || return 1
	# The original name must identify this PR's first merge,
	# before the current adoption, with its own lock and exact trusted second parent.
	if [ -n "$earlier" ]; then
		[ "$original" = "$oldest" ] || return 1
		# A tag already present on develop cannot establish the start of this update.
		jq -e --arg s "$earlier" 'any(.[]; .sha == $s)' "$file" >/dev/null || return 1
		git -C "$BASIC_ROOT" show "$oldest:.starter.lock" |
			jq -e --arg t "$branch_tag" --arg s "$earlier" '.upstreamTag == $t and .upstreamCommit == $s' >/dev/null || return 1
	fi
	jq -s 'add | unique' "$directory/all-conflicts" >"$directory/conflicts.json" || return 1
	jq -s 'add | unique' "$directory/all-semantic" >"$directory/semantic.json" || return 1
	git -C "$BASIC_ROOT" rev-list "$head" "^$develop" "^$starter" | jq -Rsc 'split("\n") | map(select(length > 0))' >"$directory/new.json" || return 1
	jq --slurpfile new "$directory/new.json" 'map(select(.sha as $s | $new[0] | index($s) != null))' "$file" >"$directory/authored.json" || return 1
	printf '%s\n' "$tag" >"$directory/starter-tag" # labels the shared assignment without changing back-merge policy
)

# Reserve the namespace even for a malformed, forked or retargeted release.
release_candidate() {
	printf '%s' "$1" | jq -e '(.head.ref // "") | startswith("release/")' >/dev/null
}

release_metadata() {
	printf '%s' "$1" | jq -e '
		.base.ref == "main" and (.head.ref | test("^release/v[0-9]+\\.[0-9]+\\.[0-9]+\\z")) and
		(.head.sha | test("^[0-9a-f]{40}\\z")) and (.user.login | strings | test("\\S")) and
		(.head.repo.full_name | strings | length > 0) and .head.repo.full_name == .base.repo.full_name
	' >/dev/null 2>&1
}

# Raw NUL-delimited records preserve both sides of renames and arbitrary path bytes.
release_paths() {
	local directory=$1 version=$2 meta path valid bad=0
	while IFS= read -r -d '' meta; do
		IFS= read -r -d '' path || return 1
		valid=0
		case "$path" in
		CHANGELOG.md | UPGRADING.md | docs/extension-points/index.md | docs/api/topics/index.md | "docs/qa/$version.md" | plan/README.md) valid=1 ;;
		fixtures/demo/starter/set.json) valid=1 ;;
		changelog.d/*/* | upgrading.d/*/*) ;;
		changelog.d/* | upgrading.d/*) valid=1 ;;
		esac
		case "$meta" in
		':100644 100644 '* | ':000000 100644 '* | ':100644 000000 '*) ;;
		*) valid=0 ;;
		esac
		if [ "$path" = fixtures/demo/starter/set.json ] && [[ "$version" != *.0 || "$meta" != ':100644 100644 '* ]]; then
			valid=0
		fi
		if [ "$valid" != 1 ]; then
			printf 'Invalid release path or mode: %q\n' "$path" >&2
			bad=1
		fi
	done <"$directory/raw"
	return "$bad"
}

# release_evidence <pr> <pr-json> <commits-json-file> <directory>
release_evidence() (
	set -euo pipefail
	local pr=$1 json=$2 file=$3 directory=$4 head version main develop cut inherited merges
	case "$pr" in '' | *[!0-9]*) return 1 ;; esac
	release_metadata "$json" || { info 'Expected same-repository release/vX.Y.Z into main with opener and head'; return 1; }
	head=$(printf '%s' "$json" | jq -r .head.sha) || return 1
	version=$(printf '%s' "$json" | jq -r '.head.ref | split("/")[1]') || return 1
	mkdir -p "$directory" || return 1
	cd "$BASIC_ROOT" || return 1
	[ "$(git rev-parse --is-shallow-repository)" = false ] || { info 'Release requires complete history'; return 1; }
	git fetch -q --no-tags origin '+refs/heads/main:refs/remotes/origin/main' \
		'+refs/heads/develop:refs/remotes/origin/develop' 2>/dev/null &&
		verify_review_head "$pr" "$head" 2>/dev/null || { info 'Cannot fetch matching release refs'; return 1; }
	main=$(git rev-parse --verify refs/remotes/origin/main) || return 1
	develop=$(git rev-parse --verify refs/remotes/origin/develop) || return 1
	printf '%s' "$json" | jq -e --arg m "$main" '(.base.sha // $m) == $m' >/dev/null &&
		git merge-base --is-ancestor "$main" "$head" || { info 'Release is behind origin/main'; return 1; }
	cut=$(git merge-base --all "$head" "$develop") &&
		git merge-base --is-ancestor "$cut" "$develop" || { info 'No unique release cut on origin/develop'; return 1; }
	merges=$(git rev-list --merges "$cut..$head") || return 1
	[ -z "$merges" ] || { info 'Release commits must be linear'; return 1; }
	inherited=$(git rev-list --count "$main..$cut") || return 1
	# A later revert must not hide a product change in the history merged into main.
	git rev-list "$cut..$head" |
		git diff-tree --stdin -r --no-commit-id --no-renames \
			--ignore-submodules=none --raw -z >"$directory/raw" || return 1
	release_paths "$directory" "$version" || return 1

	# Use fetched authors, committers and trailers. Only Gitea supplies account logins.
	git log -z --format='%H%x00%an%x00%ae%x00%cn%x00%ce%x00%B' "$cut..$head" |
		jq -Rs --slurpfile api "$file" '
			($api[0] | INDEX(.sha)) as $accounts |
			split("\u0000") | [range(0;length-1;6) as $i |
				.[$i:$i+6] as $c | $accounts[$c[0]] as $a |
				if $a == null or any($c[1:5][]; test("\\S") | not) then error("missing release author") else
				{sha:$c[0],author:$a.author,committer:$a.committer,commit:{
					author:{name:$c[1],email:$c[2]},committer:{name:$c[3],email:$c[4]},message:$c[5]}} end]' \
			>"$directory/authored.json" && commits_valid "$directory/authored.json" ||
		{ info 'Release needs commits with usable authors after the cut'; return 1; }
	git diff --no-ext-diff --no-textconv --no-renames --text --full-index "$cut..$head" >"$directory/release.diff" || return 1
	if [ -f "$directory/cut" ]; then
		[ "$(cat "$directory/cut")" = "$cut" ] || { info 'Release cut changed during verification'; return 1; }
	fi
	printf '%s\n' "$cut" >"$directory/cut" || return 1
	cat >"$directory/assignment" <<EOF
## Release review $version (head $head)
Cut D: $cut. Inherited commits: $inherited ($main..$cut).
Review only the release diff D..head. Do not review inherited product code again.
Check changelog and upgrade notes for completeness and accuracy against the inherited commits,
the release table, the version post (only its cut date may change), the version's test definition, open milestone issues and absence of unreviewed content.
A line Full-Run in the description names the full run of the cut. The jobs and bin/pr-merge.sh verify it; do not repeat its tests.
Report missing evidence explicitly.
EOF
)

# Include the resolution, not just the PR diff against develop, in both assignments.
backmerge_assignment() {
	[ -f "$1/conflicts.json" ] || return 0
	if [ -f "$1/starter-tag" ]; then
		printf '\n## Starter-update resolution (trusted Git evidence, %s)\n' "$(cat "$1/starter-tag")"
	else
		printf '\n## Back-merge resolution (trusted Git evidence)\n'
	fi
	printf '\nConflicted files: '
	jq -c . "$1/conflicts.json" || return 1
	if [ -f "$1/semantic.json" ] && [ "$(jq length "$1/semantic.json")" -gt 0 ]; then
		printf '\nSemantic resolution edits (not conflicts; look at these deliberately): '
		jq -c . "$1/semantic.json" || return 1
	fi
	if [ -f "$1/starter-tag" ]; then
		printf '\nReview this diff from the automatic merge tree (including conflict markers) to the adoption merge tree:\n'
	else
		printf '\nReview this diff from the automatic merge tree (including conflict markers) to the head tree:\n'
	fi
	cat "$1/resolution.diff"
}

# refuse_authored <pr> <pr-json> <bot-login> <trailer-word> <other-entry> aborts when the PR opener or any commit of the PR
# was written by the model that would review it; unreadable commits abort too (fail closed).
# Optional sixth argument preserves merge evidence for the review assignment.
# Exit 5 is a policy guard refusal, never reviewer unavailability.
refuse_authored() {
	local pr=$1 pr_json=$2 login=$3 word=$4 other=$5 file hits directory rc=1
	local opener='' model mcr=0 release=0
	refuse_agy_actor "$login"
	if release_candidate "$pr_json"; then
		release=1
		rc=5
		opener=$(printf '%s' "$pr_json" | jq -r .user.login)
		[ "$opener" != "$login" ] || die_with 5 "Release opened by $login cannot be self-reviewed"
	elif ! backmerge_candidate "$pr_json" && ! starter_update_candidate "$pr_json"; then
		opener=$(printf '%s' "$pr_json" | jq -r '.user.login // ""')
		# Primary fresh MCR Codex review may cover Codex work, never mixed work.
		if [ "${AI_REVIEW_DISPATCH:-0}:${AI_REVIEW_MCR:-0}:$login:${AI_REVIEW_FALLBACK_FROM:-}" = '1:1:codex-bot:' ]; then
			mcr=1
		elif [ "$opener" = "$login" ]; then
			die_with 5 "PR #$pr was opened by $login; the same model must not review its own work (use $other)"
		fi
	fi
	{ backmerge_candidate "$pr_json" || starter_update_candidate "$pr_json"; } && rc=5
	file=$(mktemp "${TMPDIR:-/tmp}/basic-commits.XXXXXX")
	if ! reviewer_list "$(gitea_repo_path)/pulls/$pr/commits" >"$file"; then
		rm -f "$file"
		die_with "$rc" "Commits of PR #$pr not readable; author check failed"
	fi
	commits_valid "$file" || {
		rm -f "$file"
		die_with "$rc" "Commits of PR #$pr have no usable author metadata; author check failed"
	}
	if [ "$rc" = 5 ]; then
		directory=${6:-$(mktemp -d "${TMPDIR:-/tmp}/basic-review-merge.XXXXXX")}
		if [ "$release" = 1 ]; then
			release_evidence "$pr" "$pr_json" "$file" "$directory" && rc=0
		elif backmerge_candidate "$pr_json"; then
			backmerge_evidence "$pr" "$pr_json" "$file" "$directory" && rc=0
		else
			starter_update_evidence "$pr" "$pr_json" "$file" "$directory" && rc=0
		fi
		if [ "$rc" != 0 ]; then
			rm -f "$file"
			[ -n "${6:-}" ] || rm -rf "$directory"
			[ "$release" = 0 ] || die_with 5 "PR #$pr is not a verified release; author check failed"
			die_with 5 "PR #$pr is not a verified back-merge or starter update; author check failed"
		fi
		cp "$directory/authored.json" "$file" || die_with 5 'Merge authors unavailable'
		[ -n "${6:-}" ] || rm -rf "$directory"
	fi
	if ! model=$(source_model "$file" "$opener") || ! hits=$(author_hits "$file" "$login" "$word"); then
		rm -f "$file"
		die "Commits of PR #$pr not evaluable; author check failed"
	fi
	hits=$(printf '%s' "$hits" | tr '\n' ' ')
	rm -f "$file"
	[ "$mcr" = 1 ] || [ -z "$hits" ] || die_with 5 "PR #$pr has commits written by $login/$word ($hits); the same model must not review its own work (use $other)"
	[ "$model" != mixed ] || die_with 5 "PR #$pr has mixed authors"
}
