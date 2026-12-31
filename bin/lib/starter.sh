# shellcheck shell=bash
# Shared tag and boundary rules for recording overrides and reviewing upstream changes.

# starter_no_git_cleanup: no git command below this process starts the automatic clean-up (#2727). After a commit, merge or
# fetch with many new objects it goes on in the background and holds HEAD.lock while it expires the reflog, so the next
# command, here or in the shell of the caller, stops with "cannot lock ref 'HEAD'". The environment changes no setting.
starter_no_git_cleanup() {
	local n=${GIT_CONFIG_COUNT:-0}
	export "GIT_CONFIG_KEY_$n=gc.auto" "GIT_CONFIG_VALUE_$n=0"
	export "GIT_CONFIG_KEY_$((n + 1))=maintenance.auto" "GIT_CONFIG_VALUE_$((n + 1))=false"
	export GIT_CONFIG_COUNT=$((n + 2))
}

# Resolves a tag to its commit from a local ref, else from the upstream remote or STARTER_UPSTREAM_URL. Prints the commit.
starter_try_tag() {
	local tag=$1 ref="refs/tags/$1"
	git check-ref-format "$ref" >/dev/null 2>&1 || die_with 2 "$starter_name: invalid ${2:-tag}: $tag"
	if ! git rev-parse --verify "$ref^{commit}" >/dev/null 2>&1; then
		if git remote get-url upstream >/dev/null 2>&1; then
			GIT_TERMINAL_PROMPT=0 git fetch --no-tags upstream "$ref:$ref" >/dev/null 2>&1 || true
		elif [ -n "${STARTER_UPSTREAM_URL:-}" ]; then
			GIT_TERMINAL_PROMPT=0 git fetch --no-tags -- "$STARTER_UPSTREAM_URL" "$ref:$ref" >/dev/null 2>&1 || true
		fi
	fi
	git rev-parse --verify "$ref^{commit}" 2>/dev/null
}

starter_resolve_tag() {
	starter_try_tag "$@" ||
		die_with 2 "$starter_name: cannot resolve tag $1; provide it locally or configure the upstream remote or STARTER_UPSTREAM_URL"
}

# The starter commit that an adoption of <tag> brought into the history: the second parent of the merge commit that
# adopted it (bin/starter-update.sh, or a manual `git merge --no-ff <tag>`), or the parent of the initialization commit.
starter_commit_from_history() {
	local tag=$1 sha parents subject commit
	while IFS=$'\t' read -r sha parents subject; do
		commit=''
		case "$subject" in
		"chore(starter): adopt starter $tag" | "Merge tag '$tag'"*)
			case "$parents" in *" "*) commit=${parents#* }; commit=${commit%% *} ;; esac ;;
		"chore(starter): initialize "*" from starter $tag")
			commit=${parents%% *} ;;
		esac
		# A starter commit has .starter.json and never .starter.lock; a build-out commit has both.
		if [ -n "$commit" ] && git cat-file -e "$commit:.starter.json" 2>/dev/null && ! git cat-file -e "$commit:.starter.lock" 2>/dev/null; then
			printf '%s\n' "$commit"
			return 0
		fi
	done < <(git log --fixed-strings --grep="$tag" --format='%H%x09%P%x09%s' HEAD 2>/dev/null)
	return 1
}

# The commit that defines the boundary (#1090), without network and without a tag: the upstream commit recorded in
# .starter.lock, which a merge of the tag made an ancestor of HEAD. A lock from before upstreamCommit falls back to the
# tag, then to the merge that adopted it, then to the upstream remote.
starter_resolve_base() {
	local tag=$1 commit sha_re='^([0-9a-f]{40}|[0-9a-f]{64})$' shallow=''
	commit=$(jq -r 'if has("upstreamCommit") then .upstreamCommit else "" end | tostring' .starter.lock 2>/dev/null) ||
		die_with 2 "$starter_name: cannot read upstreamCommit from .starter.lock"
	if [ -n "$commit" ]; then
		[[ $commit =~ $sha_re ]] || die_with 2 "$starter_name: upstreamCommit in .starter.lock is not a commit SHA"
		[ "$(git rev-parse --is-shallow-repository 2>/dev/null)" != true ] || shallow=' (this is a shallow clone)'
		git cat-file -e "$commit^{commit}" 2>/dev/null ||
			die_with 2 "$starter_name: starter commit $commit ($tag) is not in this repository's history$shallow; use a full clone (git fetch --unshallow, or checkout with the full history in CI)"
		! git cat-file -e "$commit:.starter.lock" 2>/dev/null ||
			die_with 2 "$starter_name: upstreamCommit $commit ($tag) is a build-out commit, not a starter commit; set it to the commit of the starter tag $tag"
		git merge-base --is-ancestor "$commit" HEAD 2>/dev/null ||
			die_with 2 "$starter_name: starter commit $commit ($tag) is not an ancestor of HEAD$shallow; adopt starter releases with bin/starter-update.sh (a merge commit, never a squash) and use a full clone"
		printf '%s\n' "$commit"
		return 0
	fi
	git check-ref-format "refs/tags/$tag" >/dev/null 2>&1 || die_with 2 "$starter_name: invalid upstreamTag: $tag"
	git rev-parse --verify "refs/tags/$tag^{commit}" 2>/dev/null && return 0
	starter_commit_from_history "$tag" && return 0
	starter_try_tag "$tag" upstreamTag && return 0
	die_with 2 "$starter_name: cannot resolve tag $tag and .starter.lock has no upstreamCommit; provide the tag (upstream remote or STARTER_UPSTREAM_URL), or record the adopted commit once with: git fetch upstream tag $tag --no-tags && jq --arg c \"\$(git rev-parse '$tag^{commit}')\" '.upstreamCommit = \$c' .starter.lock >.starter.lock.new && mv .starter.lock.new .starter.lock"
}

starter_load_manifest() {
	local tag=$1 pattern
	base=$(starter_resolve_base "$tag") || exit 2
	# Only the base tag defines the boundary; a build-out cannot widen its own rules.
	manifest=$(git show "$base:.starter.json" 2>/dev/null) ||
		die_with 2 "$starter_name: .starter.json is missing from base tag $tag"
	printf '%s' "$manifest" | jq -e '.version == 1 and (.buildOutPaths | type == "array") and
		(.additivePaths | type == "array") and
		all(.buildOutPaths[], .additivePaths[]; type == "string" and length > 0)' >/dev/null 2>&1 ||
		die_with 2 "$starter_name: invalid boundary manifest .starter.json in base tag $tag"
	patterns=() build_patterns=()
	while IFS= read -r -d '' pattern; do
		# Bash case wildcards cross /; collapse ** without evaluating manifest text.
		build_patterns[${#build_patterns[@]}]=${pattern//\*\*/\*}
	done < <(printf '%s' "$manifest" | jq -j '.buildOutPaths[] | ., "\u0000"')
	while IFS= read -r -d '' pattern; do
		patterns[${#patterns[@]}]=${pattern//\*\*/\*}
	done < <(printf '%s' "$manifest" | jq -j '.buildOutPaths[], .additivePaths[] | ., "\u0000"')
}

starter_is_build_path() {
	local pattern
	for pattern in ${build_patterns[@]+"${build_patterns[@]}"}; do
		case "$1" in $pattern) return 0 ;; esac
	done
	return 1
}

starter_valid_path() {
	case "/$1/" in *//* | */../* | */./*) return 1 ;; esac
	return 0
}

starter_no_symlinks() {
	local path=$1
	while [ -n "$path" ]; do
		[ ! -L "./$path" ] || return 1
		case "$path" in */*) path=${path%/*} ;; *) break ;; esac
	done
}

# The folders the presentation of the starter lives in. Initialization and update delete what the manifest names, so an
# entry anywhere else stops the script: a manifest comes from a clone and must not reach files outside these folders.
starter_blog=fixtures/demo/starter
starter_presentation_roots=(
	frontend/libs/core/pages-default/starter-topics/content
	frontend/apps/public/public/assets/starter
	"$starter_blog"
)

# starter_load_presentation <manifest-json>: fills `presentation` with the paths of `presentationPaths`, checked and
# without a trailing `/**`. A manifest without that key is from before it and had the articles only. Runs in the root of the project.
starter_load_presentation() {
	local entry path root allowed
	presentation=()
	printf '%s' "$1" | jq -e 'if has("presentationPaths") then .presentationPaths else [] end | type == "array" and
		all(.[]; type == "string" and all(explode[]; . >= 32 and . != 127))' >/dev/null 2>&1 ||
		die_with 2 "$starter_name: presentationPaths in .starter.json must be a list of paths"
	while IFS= read -r -d '' entry; do
		path=${entry%/\*\*} allowed=0
		case "$path" in *[*?[\\]*) die_with 2 "$starter_name: presentationPaths entry with a wildcard inside: '$entry'" ;; esac
		for root in "${starter_presentation_roots[@]}"; do
			case "$path" in "$root" | "$root"/?*) allowed=1 ;; esac
		done
		[ "$allowed" -eq 1 ] && starter_valid_path "$path" ||
			die_with 2 "$starter_name: presentationPaths entry outside the presentation folders: '$entry'"
		starter_no_symlinks "$path" ||
			die_with 2 "$starter_name: presentationPaths entry leads through a symbolic link: '$entry'"
		presentation[${#presentation[@]}]=$path
	done < <(printf '%s' "$1" | jq -j --arg articles "${starter_presentation_roots[0]}/**" \
		'(if has("presentationPaths") then .presentationPaths else [$articles] end)[] | ., "\u0000"')
}

starter_is_presentation() {
	local path
	for path in ${presentation[@]+"${presentation[@]}"}; do
		case "$1" in "$path" | "$path"/*) return 0 ;; esac
	done
	return 1
}

# The minute at which the complete nightly run of the pipeline starts is the project's own (#3037): several projects on the
# same runners must not begin together. Only that one line may differ, and only in its minute and hour.
starter_pipeline=.gitea/workflows/ci.yml
starter_nightly_line="^    - cron: '([0-9]|[1-5][0-9]) ([0-9]|1[0-9]|2[0-3]) \\* \\* \\*'\$"

# starter_nightly_minute <project name>: "minute hour" in UTC, derived from the name, 00:00 to 03:59 and never the minute of the starter.
starter_nightly_minute() {
	local at
	at=$(($(printf '%s' "$1" | cksum | cut -d ' ' -f 1) % 239))
	[ "$at" -lt 137 ] || at=$((at + 1)) # 02:17 is the starter's
	printf '%s %s\n' "$((at % 60))" "$((at / 60))"
}

# starter_set_nightly <file> <minute hour>: false when the file has not exactly one such line.
starter_set_nightly() {
	[ "$(grep -cE "$starter_nightly_line" "$1")" = 1 ] || return 1
	AT=$2 LINE=$starter_nightly_line perl -pi -e 's/$ENV{LINE}/    - cron: \x27$ENV{AT} * * *\x27/' "$1"
}

# starter_nightly_of: the "minute hour" of the pipeline file on the standard input, empty without one.
starter_nightly_of() { sed -nE "s/$starter_nightly_line/\\1 \\2/p" | head -n 1; }

# starter_only_nightly <base> [<commit>]: the pipeline file of the commit, else of HEAD, the index and the worktree, equals that
# of <base> except for this one line, which each of them has exactly once. The mode counts as well: an executable bit is a change of the file.
starter_only_nightly() {
	local base_bytes base_mode mode other
	without() { # <command that prints the file>
		[ "$("$@" 2>/dev/null | grep -cE "$starter_nightly_line")" = 1 ] || return 1
		"$@" | sed -E "s/$starter_nightly_line/nightly/" | git hash-object --stdin
	}
	mode_in() { git ls-tree "$1" -- "$starter_pipeline" | cut -d ' ' -f 1; }
	base_bytes=$(without git show "$1:$starter_pipeline") || return 1
	base_mode=$(mode_in "$1") && [ -n "$base_mode" ] || return 1
	if [ -n "${2:-}" ]; then
		[ "$(mode_in "$2")" = "$base_mode" ] && [ "$(without git show "$2:$starter_pipeline")" = "$base_bytes" ]
		return
	fi
	[ -f "$starter_pipeline" ] && [ ! -L "$starter_pipeline" ] || return 1
	[ "$(mode_in HEAD)" = "$base_mode" ] || return 1
	[ "$(git ls-files -s -- "$starter_pipeline" | cut -d ' ' -f 1)" = "$base_mode" ] || return 1
	# Where Git does not follow the bit of the file system (core.fileMode), only HEAD and the index can hold one.
	if [ "$(git config --bool core.fileMode)" != false ]; then
		mode=100644
		[ ! -x "$starter_pipeline" ] || mode=100755
		[ "$mode" = "$base_mode" ] || return 1
	fi
	for other in HEAD: :; do
		[ "$(without git show "$other$starter_pipeline")" = "$base_bytes" ] || return 1
	done
	[ "$(without cat "$starter_pipeline")" = "$base_bytes" ]
}

# starter_nightly_permitted <root>: the pipeline has one schedule and it is a daily one. In the starter it is the minute of the
# starter, in a project (it has a lock) the one the project chose.
starter_nightly_permitted() {
	local file=$1/$starter_pipeline line
	line=$(grep -E '^[^#]*cron:' "$file") || return 1
	[ "$(printf '%s\n' "$line" | wc -l | tr -d ' ')" = 1 ] || return 1
	if [ -f "$1/.starter.lock" ]; then
		[[ $line =~ $starter_nightly_line ]]
	else
		[ "$line" = "    - cron: '17 2 * * *'" ]
	fi
}

# starter_returned_presentation <base>: files of a presentation the project does not have and that a merge by hand brought:
# those bin/starter-update.sh keeps out by the same two rules. The version posts never enter a project that has none of them,
# also when it is older than that folder. Articles and pictures stay out when the project had removed them; a project from
# before them removed nothing and receives them.
starter_returned_presentation() {
	local part commit before of_starter previous
	for part in ${presentation[@]+"${presentation[@]}"}; do
		[ -n "$(git ls-files -- "$part" | head -n 1)" ] || continue
		of_starter=$(git ls-tree -r --name-only "$1" -- "$part" | sort)
		while IFS= read -r commit; do
			before=$(git rev-parse -q --verify "$commit^1") || continue
			# A project that kept the starter's files, or some of them, only got the new ones.
			[ -z "$(comm -12 <(git ls-tree -r --name-only "$before" -- "$part" | sort) <(printf '%s\n' "$of_starter"))" ] || continue
			if [ "$part" != "$starter_blog" ]; then
				previous=$(git merge-base "$before" "$1") || continue
				[ -n "$(git ls-tree -r --name-only "$previous" -- "$part" | head -n 1)" ] || continue
			fi
			# Its own files at that address are the project's.
			comm -12 <(git ls-files -- "$part" | sort) <(printf '%s\n' "$of_starter")
			break
		done < <(git log --first-parent -m --diff-filter=A --format=%H "$1..HEAD" -- "$part" 2>/dev/null)
	done
}

# Resolve a flat mail mapping against each tag independently, including after checkedAt advances.
starter_mail_leaf() {
	local ref=$1 path=$2 destination=$3 candidate found='' files
	if [[ $path =~ ^backend/templates/core/mail/[a-z0-9_-]+\.[a-z][a-z]\.(html|txt)\.twig$ ]] &&
		! git cat-file -e "$ref:$path" 2>/dev/null; then
		files=$(git ls-tree -r --name-only "$ref" -- backend/templates/core/mail) || return 1
		while IFS= read -r candidate; do
			[[ $candidate =~ ^backend/templates/core/mail/[a-z]+/[^/]+$ ]] || continue
			[ "${candidate##*/}" = "${path##*/}" ] || continue
			[ -z "$found" ] || return 1
			found=$candidate
		done <<<"$files"
	fi
	printf -v "$destination" '%s' "${found:-$path}"
}

starter_report_overrides() {
	local project core checked old new previous current index=0 advance='[]' changed answer skipped=0 tmp
	[ ! -L .starter.lock ] || die_with 2 'starter-check: lock must not be a symlink'
	jq -e '(.overrides | type == "array") and all(.overrides[];
		type == "object" and all(.project, .core, .checkedAt;
			type == "string" and length > 0 and (contains("\u0000") | not)))' .starter.lock >/dev/null 2>&1 ||
		die_with 2 'starter-check: malformed overrides'
	# Keep stdin for terminal confirmation; fd 3 carries NUL-delimited lock fields.
	while IFS= read -r -d '' project <&3 && IFS= read -r -d '' core <&3 && IFS= read -r -d '' checked <&3; do
		starter_valid_path "$project" && starter_valid_path "$core" && starter_is_build_path "$project" ||
			die_with 2 'starter-check: malformed override path'
		case "$core" in */core/*) ;; *) die_with 2 'starter-check: override core must contain /core/' ;; esac
		old=$(starter_resolve_tag "$checked") || exit 2
		new=$base changed=1
		starter_mail_leaf "$old" "$core" previous || die_with 2 'starter-check: cannot resolve previous template'
		starter_mail_leaf "$new" "$core" current || die_with 2 'starter-check: cannot resolve current template'
		if [ "$previous" != "$current" ] && git cat-file -e "$old:$previous" 2>/dev/null && git cat-file -e "$new:$current" 2>/dev/null; then
			printf '%s: moved (%s to %s)\n' "$project" "$previous" "$current"
			git diff --no-ext-diff --no-textconv "$old:$previous" "$new:$current" || die_with 2 'starter-check: cannot compare moved template'
		elif [ "$old" = "$new" ] || git diff --no-ext-diff --no-textconv --quiet "$old" "$new" -- "$previous" "$current"; then
			printf '%s: unchanged (%s)\n' "$project" "$current"
			changed=0
		elif ! git cat-file -e "$new:$current" 2>/dev/null; then
			printf '%s: core file removed (%s)\n' "$project" "$current"
		elif ! git cat-file -e "$old:$previous" 2>/dev/null; then
			printf '%s: core file added since checkedAt (%s)\n' "$project" "$current"
		else
			printf '%s: CHANGED (%s)\n' "$project" "$current"
			git diff --no-ext-diff --no-textconv "$old" "$new" -- "$previous" "$current" || die_with 2 'starter-check: cannot compare override'
		fi
		answer=n
		if [ "$changed" -eq 0 ] || [ "$yes" -eq 1 ]; then
			answer=y
		elif [ -t 0 ]; then
			printf 'Mark %s reviewed at %s? [y/N] ' "$project" "$tag"
			IFS= read -r answer || answer=n
		else
			skipped=1
		fi
		case "$answer" in y | Y)
			if [ "$checked" != "$tag" ]; then
				advance=$(printf '%s' "$advance" | jq --argjson i "$index" '. + [$i]')
			fi ;;
		esac
		index=$((index + 1))
	done 3< <(jq -j '.overrides[] | .project, "\u0000", .core, "\u0000", .checkedAt, "\u0000"' .starter.lock)
	[ "$skipped" -eq 0 ] || printf 'starter-check: no terminal; changed overrides not advanced (use --yes after review)\n'
	[ "$advance" != '[]' ] || return 0
	tmp=$(mktemp .starter.lock.XXXXXX) || die_with 2 'starter-check: cannot create temporary lock'
	trap 'rm -f "$tmp"' EXIT
	jq --arg tag "$tag" --argjson indices "$advance" 'reduce $indices[] as $i (.; .overrides[$i].checkedAt = $tag)' \
		.starter.lock >"$tmp" && mv -f "$tmp" .starter.lock || die_with 2 'starter-check: cannot rewrite lock'
	trap - EXIT
}
