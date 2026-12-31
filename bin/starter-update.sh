#!/bin/bash
# Adopt a starter tag without changing build-out bytes (R-41-06, R-41-08), three-way aware (#1089): a build-out path
# that the release changes and the build-out never modified is taken from the release and reported; a path that both
# changed is a conflict (rollback) unless --keep-build-out confirms that the build-out version stays. Files that
# starter-init seeds or rewrites (.starter.json seededPaths) belong to the build-out: never a conflict, the build-out
# version is kept and the release's change is reported with its diff.
# Post-update override review reports Core changes; noninteractive runs leave them
# unconfirmed and amend only automatic checkedAt advances for unchanged files.
set -u
set -o pipefail
. "$(dirname "$0")/lib/common.sh"
. "$(dirname "$0")/lib/starter.sh"
starter_name=starter-update
starter_no_git_cleanup

usage='Usage: bin/starter-update.sh vX.Y.Z[-test.N] [--issue <n>] [--keep-build-out]'
tag=${1:-}
[[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-test\.[0-9]+)?$ ]] || die "$usage"
shift
issue='' keep=0
while [ "$#" -gt 0 ]; do
	case "$1" in
	--issue)
		[ "$#" -ge 2 ] && [[ "$2" =~ ^[0-9]+$ ]] || die "$usage"
		issue=$2
		shift 2
		;;
	--keep-build-out) keep=1; shift ;;
	*) die "$usage" ;;
	esac
done
require_cmd git jq
cd "$(dirname "$0")/.." || die "starter-update: cannot enter project root"
# Pre-checks must not refresh the index, stash, fetch or write configuration.
export GIT_OPTIONAL_LOCKS=0
status=$(git status --porcelain --untracked-files=all) || die "starter-update: cannot read Git status"
[ -z "$status" ] || die "starter-update: worktree must be clean (tracked, staged and untracked files)"
for operation in MERGE_HEAD rebase-merge rebase-apply CHERRY_PICK_HEAD; do
	[ ! -e "$(git rev-parse --git-path "$operation")" ] || die "starter-update: running operation: $operation"
done
branch=$(git symbolic-ref --quiet --short HEAD) || die "starter-update: an update branch is required (detached HEAD)"
# Any update branch: an open update PR adopts the next tag on the same branch (#1123); main and develop stay refused.
case "$branch" in starter/update-?*) ;; *) die "starter-update: expected a starter/update-* branch, got $branch" ;; esac

# Older updaters persisted this driver for every later merge/rebase in all worktrees (#2006).
# Remove only our exact value, after the immutable pre-checks; preserve custom driver values.
if git config --local --get-all merge.ours.driver '^true$' >/dev/null 2>&1; then
	git config --local --unset-all merge.ours.driver '^true$' || die 'starter-update: cannot remove legacy merge driver'
	info 'starter-update: removed repository merge.ours.driver=true left by an older starter update'
fi

initial=$(git rev-parse --verify HEAD) || die "starter-update: cannot record initial HEAD"
recovery=$(git rev-parse --git-path starter-update-initial-head)
[ ! -e "$recovery" ] || die "starter-update: recovery file already exists: $recovery; initial HEAD for this attempt: $initial"
started=0
merge_kept=0
migration_started=0
migration_skipped=0
remaining_from=''
step='record recovery HEAD'
# print_remaining_steps <first-step>: lists the post steps that did not run, from <first-step> onward.
print_remaining_steps() {
	local first=$1
	info 'starter-update: remaining steps to run by hand (regenerate design/tokens.report.md and commit any report or .starter.lock changes):'
	if [ "$first" = migrate ] || [ "$migration_skipped" -eq 1 ]; then
		info '  make migrate'
		info '  bin/content-upgrade.sh --dry-run'
	fi
	info '  (cd frontend && corepack yarn tokens:build)   # or: docker exec <APP_NAME>_node yarn tokens:build'
	info '  bin/starter-check.sh --overrides'
}
# All failures after recording HEAD, including signals, pass through this trap.
cleanup() {
	local rc=$?
	trap - EXIT
	set +e
	if [ "$rc" -ne 0 ]; then
		info "starter-update: failed during $step; initial HEAD: $initial"
		if [ "$merge_kept" -eq 1 ]; then
			info "starter-update: merge commit $(git rev-parse HEAD) is kept; no automatic code rollback"
			if [ "$migration_started" -eq 1 ]; then
				info 'starter-update: database migration ran or may have partly run; the database may have changed'
				info 'starter-update: make migrate (bin/db-migrate.sh) takes a backup first (R-94-06); restore that backup with bin/restore.sh, or apply a forward fix'
			else
				info 'starter-update: no migration ran; no database was touched'
			fi
		elif [ "$started" -eq 1 ]; then
			if [ -f "$(git rev-parse --git-path MERGE_HEAD)" ]; then git merge --abort; fi
			if ! git reset --hard "$initial"; then
				info "starter-update: rollback failed; recover manually to $initial (saved in $recovery)"
				exit "$rc"
			fi
			info "starter-update: rolled back to initial HEAD $initial"
		fi
		[ -z "$remaining_from" ] || print_remaining_steps "$remaining_from"
	fi
	rm -f "$recovery" "$recovery.lock.tmp"
	exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
set -e
printf '%s\n' "$initial" >"$recovery"
step='validate build-out lock'
jq -e 'type == "object" and (.upstreamTag | type == "string") and (.overrides | type == "array")' .starter.lock >/dev/null ||
	die "starter-update: invalid .starter.lock"
step='fetch upstream tags'
git remote get-url upstream >/dev/null 2>&1 || die "starter-update: remote upstream is required"
GIT_TERMINAL_PROMPT=0 git fetch upstream --tags
ref="refs/tags/$tag"
step="resolve tag $tag"
git rev-parse --verify "$ref^{commit}" >/dev/null 2>&1 || die "starter-update: tag $tag is missing or is not a commit"
if git merge-base --is-ancestor "$ref" HEAD; then die "starter-update: $tag is already adopted"; fi
message="chore(starter): adopt starter $tag"
[ -z "$issue" ] || message=$(printf '%s\n\nRefs #%s' "$message" "$issue")
step='read the boundary manifest'
manifest=$(git show "$ref:.starter.json") || die "starter-update: .starter.json missing from tag $tag"
printf '%s' "$manifest" | jq -e '.version == 1 and (.buildOutPaths | type == "array") and
	(.additivePaths | type == "array") and
	all(.buildOutPaths[], .additivePaths[]; type == "string" and length > 0)' >/dev/null ||
	die "starter-update: invalid boundary manifest .starter.json in tag $tag"
build=() additive=() seeded=() generated=(design/tokens.report.md)
while IFS= read -r -d '' pattern; do
	build[${#build[@]}]=${pattern//\*\*/\*}
done < <(printf '%s' "$manifest" | jq -j '.buildOutPaths[] | ., "\u0000"')
while IFS= read -r -d '' pattern; do
	additive[${#additive[@]}]=${pattern//\*\*/\*}
done < <(printf '%s' "$manifest" | jq -j '.additivePaths[] | ., "\u0000"')
while IFS= read -r -d '' pattern; do
	seeded[${#seeded[@]}]=${pattern//\*\*/\*}
done < <(printf '%s' "$manifest" | jq -j '(.seededPaths // [])[] | strings | ., "\u0000"')
# Match exactly as starter-check does, then use literal Git pathspecs for byte checks.
is_build_path() {
	local pattern allowed=0
	for pattern in ${build[@]+"${build[@]}"}; do
		case "$1" in $pattern) allowed=1; break ;; esac
	done
	for pattern in ${additive[@]+"${additive[@]}"}; do
		case "$1" in $pattern) allowed=0; break ;; esac
	done
	[ "$allowed" -eq 1 ]
}
is_seeded() {
	local pattern
	for pattern in ${seeded[@]+"${seeded[@]}"}; do
		case "$1" in $pattern) return 0 ;; esac
	done
	return 1
}
in_list() {
	local needle=$1 item
	shift
	for item in "$@"; do [ "$item" != "$needle" ] || return 0; done
	return 1
}
is_generated() { in_list "$1" ${generated[@]+"${generated[@]}"}; }
# The presentation of the starter, which initialization removes from a build-out (#2609).
starter_load_presentation "$manifest"
# presentation_part <tree> <path>: the files of one part of the presentation in that tree, NUL-delimited.
presentation_part() { git ls-tree -r --name-only -z "$1" -- "$2"; }
same_bytes() { git diff --no-ext-diff --no-textconv --quiet "$1" "$2" -- ":(literal)$3"; }

both_changed_die() {
	printf '%s\n' "$@" >&2
	die "starter-update: $tag and the build-out both changed these build-out paths; merge them by hand (git merge --no-ff $tag), or rerun with --keep-build-out to keep the build-out version and ignore the release change"
}
step="merge $tag"
started=1
# Without rename detection, a copy of a removed article in the project's own folder stays a file of the project; Git
# would take it for the renamed article and carry the release's change into it. The default strategy ignores the option
# in an older Git (2.47 in the pipeline); `recursive` honours it there and is another name for the default since 2.50.
if ! git -c merge.ours.driver=true merge -s recursive -X no-renames --no-ff -m "$message" "$ref"; then
	# A build-out path that the build-out deleted and the release changed is a modify/delete conflict, which the merge
	# driver does not cover (#1913). It is a both-changed path: --keep-build-out keeps the deletion (a seeded path
	# always does); any other conflict stays a failure.
	step='resolve build-out deletions the release changed'
	unmerged=() deleted_conflicts=()
	while IFS= read -r -d '' path; do unmerged[${#unmerged[@]}]=$path; done < <(git diff --name-only --diff-filter=U -z)
	only_deletions=1 nightly=''
	for path in ${unmerged[@]+"${unmerged[@]}"}; do
		stages=$(git ls-files -u -- ":(literal)$path" | awk '{printf "%s", $3}')
		if starter_is_presentation "$starter_blog" && [[ "$path" == "$starter_blog/"* ]]; then
			continue
		elif [ "$path" = "$starter_pipeline" ] && starter_only_nightly "$(git merge-base "$initial" "$ref")" "$initial"; then
			nightly=$(git show "$initial:$path" | starter_nightly_of)
		elif [ "$stages" = 13 ] && starter_is_presentation "$path"; then
			continue # the project removed it, so it stays removed; what the release adds is taken out below
		elif [ "$stages" = 13 ] && is_build_path "$path"; then
			is_seeded "$path" || is_generated "$path" || deleted_conflicts[${#deleted_conflicts[@]}]=$path
		else
			only_deletions=0
		fi
	done
	if [ "${#unmerged[@]}" -eq 0 ] || [ "$only_deletions" -eq 0 ]; then
		printf '%s\n' ${unmerged[@]+"${unmerged[@]}"} >&2
		die "starter-update: merge failed: starter defect or boundary violation; record a type:lesson issue by hand"
	fi
	if [ "${#deleted_conflicts[@]}" -gt 0 ] && [ "$keep" -eq 0 ]; then both_changed_die "${deleted_conflicts[@]}"; fi
	for path in "${unmerged[@]}"; do
		if [ "$path" = "$starter_pipeline" ]; then
			# The release changed the lines around the minute of the project: its file, with that minute.
			git show "$ref:$path" >"$path"
			starter_set_nightly "$path" "$nightly" || die "starter-update: $path of $tag has no nightly run; set its time by hand"
			git add -- "$path"
			continue
		fi
		git rm -q -f -- ":(literal)$path"
	done
	git commit -q -m "$message"
fi

# The merge base of the initial HEAD and the release is the previously adopted starter commit, the base of the three-way
# comparison and the one the merge itself uses (a stale or missing lock field cannot mislead it).
step='find the previously adopted starter commit'
prev=$(git merge-base "$initial" "$ref") || die "starter-update: no common ancestor of the build-out and $tag"
# A new article or picture makes no conflict, so the merge brings it in. A part of the presentation that the project
# removed completely stays away with its new files too: one article alone is an incomplete set.
step='keep the removed presentation out'
returned=()
# A build-out may already have its own set at this address, even before the first release with version posts.
if starter_is_presentation "$starter_blog" && ! git diff --quiet "$initial" -- "$starter_blog"; then
	git restore --source="$initial" --staged --worktree -- "$starter_blog"
fi
for part in ${presentation[@]+"${presentation[@]}"}; do
	[ "$part" != "$starter_blog" ] || continue
	[ -n "$(presentation_part "$prev" "$part" | tr -d '\0')" ] || continue
	[ -z "$(presentation_part "$initial" "$part" | tr -d '\0')" ] || continue
	while IFS= read -r -d '' path; do returned[${#returned[@]}]=$path; done < <(presentation_part HEAD "$part")
done
if [ "${#returned[@]}" -gt 0 ]; then
	for path in "${returned[@]}"; do git rm -q -f -- ":(literal)$path"; done
fi
if ! git diff --cached --quiet; then git commit -q --amend --no-edit; fi
step='classify the build-out paths the release changes'
accepted=() conflicts=() seeded_kept=() generated_regen=()
while IFS= read -r -d '' path; do
	is_build_path "$path" || continue
	if same_bytes "$prev" "$initial" "$path"; then
		accepted[${#accepted[@]}]=$path
	elif is_generated "$path"; then
		generated_regen[${#generated_regen[@]}]=$path
	elif is_seeded "$path"; then
		seeded_kept[${#seeded_kept[@]}]=$path
	else
		conflicts[${#conflicts[@]}]=$path
	fi
done < <(git diff --no-ext-diff --no-textconv --no-renames --name-only -z "$prev" "$ref" --)
if [ "${#conflicts[@]}" -gt 0 ] && [ "$keep" -eq 0 ]; then
	both_changed_die "${conflicts[@]}"
fi
deviations=()
while IFS= read -r -d '' path; do
	is_build_path "$path" || continue
	# The release's version is expected for an accepted path; every other build-out path must be untouched.
	if in_list "$path" ${accepted[@]+"${accepted[@]}"} && same_bytes "$ref" HEAD "$path"; then continue; fi
	deviations[${#deviations[@]}]=$path
done < <(git diff --no-ext-diff --no-textconv --no-renames --name-only -z "$initial" HEAD --)
if [ "${#deviations[@]}" -gt 0 ]; then
	printf '%s\n' "${deviations[@]}" >&2
	die "starter-update: build-out bytes changed: starter defect or boundary violation; record a type:lesson issue by hand"
fi
if [ "${#accepted[@]}" -gt 0 ]; then
	info "starter-update: $tag changes build-out paths the build-out had not modified; the release version was taken (review them):"
	printf '  %s\n' "${accepted[@]}" >&2
fi
if [ "${#seeded_kept[@]}" -gt 0 ]; then
	info "starter-update: $tag changes files that starter-init seeded; the build-out version was kept (apply the change by hand if wanted):"
	printf '  %s\n' "${seeded_kept[@]}" >&2
	for path in "${seeded_kept[@]}"; do
		git diff --no-ext-diff --no-textconv --no-renames "$prev" "$ref" -- ":(literal)$path" >&2 || true
	done
fi
if [ "${#generated_regen[@]}" -gt 0 ]; then
	info "starter-update: $tag and the build-out both changed generated paths (tokens:build regenerates them):"
	printf '  %s\n' "${generated_regen[@]}" >&2
fi
if [ "${#conflicts[@]}" -gt 0 ]; then
	info "starter-update: --keep-build-out kept the build-out version of these paths, which $tag also changed (review them):"
	printf '  %s\n' "${conflicts[@]}" >&2
fi

# Older tags predate the generated index. The ordinary merge owns both paths.
if [ -f docs/extension-points/index.md ]; then
	info "starter-update: review UPGRADING.md for each adopted release and docs/extension-points/index.md for the extension reference"
fi

step='advance and commit .starter.lock'
jq --arg tag "$tag" --arg initial "$initial" --arg commit "$(git rev-parse "$ref^{commit}")" \
	'.upstreamTag = $tag | .upstreamCommit = $commit | .initialHead = $initial' .starter.lock >"$recovery.lock.tmp"
cat "$recovery.lock.tmp" >.starter.lock
git add -- .starter.lock
git commit --amend --no-edit
if [ "${STARTER_UPDATE_SKIP_POST:-0}" = 1 ]; then
	info 'starter-update: post steps skipped (STARTER_UPDATE_SKIP_POST=1); regenerate design/tokens.report.md with (cd frontend && corepack yarn tokens:build) and commit any changes'
else
	# The merge is complete: from here on a failing step keeps it.
	merge_kept=1
	step='make migrate'
	# Only the .env of this checkout names its stack (#2716). The commands below also follow an exported DOCKER_ENV_FILE
	# or DOCKER_LIST_ROOT, which can name the stack of another checkout.
	[ -z "${DOCKER_ENV_FILE:-}" ] || info 'starter-update: the exported DOCKER_ENV_FILE is ignored; only the .env of this checkout counts'
	unset DOCKER_ENV_FILE DOCKER_LIST_ROOT
	if [ -f .env ]; then
		# DDL may already persist even when migration fails (notably on MariaDB).
		migration_started=1
		remaining_from=migrate
		make migrate
		remaining_from=''
	else
		# A worktree without .env belongs to no stack (#2716): there is no database to migrate, and none may be guessed.
		migration_skipped=1
		info 'starter-update: no .env here, so the migration was skipped; no database was touched'
		info 'starter-update: run it later, with the updated code, in the checkout that has the .env of your stack: make migrate, then bin/content-upgrade.sh --dry-run'
	fi
	step='content upgrade summary'
	# R-32-84: print what the content model upgrade would do and ask before it writes; a failure here never fails the update.
	if [ "$migration_skipped" -eq 0 ] && [ -x bin/content-upgrade.sh ]; then
		if bin/content-upgrade.sh --dry-run; then
			if [ -t 0 ]; then
				printf 'Convert the pages to blocks now (backup first, the site keeps rendering Markdown until you commit)? [y/N] '
				read -r answer || answer=n
				if [ "$answer" = y ]; then
					bin/content-upgrade.sh || info 'starter-update: content upgrade failed; fix the cause and run bin/content-upgrade.sh again'
					printf 'Switch the site to blocks now (--commit; a rollback is then the backup restore)? [y/N] '
					read -r answer || answer=n
					[ "$answer" != y ] || bin/content-upgrade.sh --commit || info 'starter-update: commit failed; run bin/content-upgrade.sh --commit again'
				fi
			else
				info 'starter-update: content upgrade not run (no terminal); run bin/content-upgrade.sh, then bin/content-upgrade.sh --commit'
			fi
		else
			info 'starter-update: the content upgrade dry run failed; run bin/content-upgrade.sh --dry-run by hand'
		fi
	fi
	step='yarn tokens:build (frontend/)'
	remaining_from=tokens
	# Host yarn or corepack first; else the running node container of this stack (as bin/stack-refresh.sh); else stop with
	# the remaining commands. The merge and, with an .env, the migration are done by then and stay.
	if command -v yarn >/dev/null 2>&1; then
		(cd frontend && yarn tokens:build)
	elif command -v corepack >/dev/null 2>&1; then
		(cd frontend && corepack yarn tokens:build)
	else
		app=$(sed -n 's/^APP_NAME=//p' .env 2>/dev/null | tail -n 1 | tr -d "\"'\r") || app='' # no .env
		node="${app}_node"
		if [ -n "$app" ] && command -v docker >/dev/null 2>&1 && docker ps --format '{{.Names}}' 2>/dev/null | grep -qFx "$node"; then
			info "starter-update: no yarn or corepack on the host; running tokens:build in the container $node"
			docker exec "$node" yarn tokens:build
		else
			done_so_far="the merge of $tag and make migrate are done"
			[ "$migration_skipped" -eq 0 ] || done_so_far="the merge of $tag is done, the migration was skipped"
			info "starter-update: $done_so_far; no yarn or corepack on the host and no running node container"
			die 'starter-update: stopped before tokens:build (merge done, remaining steps listed below)'
		fi
	fi
	remaining_from=''
	step='commit regenerated files'
	regenerated=()
	for path in ${generated[@]+"${generated[@]}"}; do
		if [ -n "$(git status --porcelain --untracked-files=all -- ":(literal)$path")" ]; then
			regenerated[${#regenerated[@]}]=$path
		fi
	done
	if [ "${#regenerated[@]}" -gt 0 ]; then
		for path in "${regenerated[@]}"; do git add -- ":(literal)$path"; done
		git commit -q --amend --no-edit
	fi
	step='starter-check.sh --overrides'
	if grep -q -- '--overrides' bin/starter-check.sh; then
		bin/starter-check.sh --overrides
	else
		info 'starter-update: skipping starter-check.sh --overrides (option unavailable in this starter version)'
	fi
fi
# --overrides can advance checkedAt after confirmation; keep that lock change committed.
step='commit override confirmations'
if ! git diff --quiet -- .starter.lock; then
	git add -- .starter.lock
	git commit --amend --no-edit
fi
step='verify clean worktree after post steps'
status=$(git status --porcelain --untracked-files=all)
[ -z "$status" ] || die "starter-update: post steps left changes; review post-step output before retrying"
info 'starter-update: if the API changed, refresh docs/project/api/openapi.json: (cd backend && php -d memory_limit=512M bin/console api:openapi:export --env=test --output=../docs/project/api/openapi.json)'
info "starter-update: adopted $tag; initial HEAD: $initial"
