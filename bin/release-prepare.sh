#!/bin/bash
# Prepares the release branch in one command (#2611, docs/release.md "The cut").
# Usage: bin/release-prepare.sh <vX.Y.0> [--run <id>] [--goal "<text of the table row>"] [--dry-run]
# Run it in a clean checkout of this repository; an untracked release file is refused, because the release would take it in. It
#   1. takes the newest commit of `develop` with a green full run (bin/lib/release-run.sh) or the run of --run; a run of another commit with
#      the same tree counts as well, for example of the pull request before its squash with the label ci:full or a manual one (#3068), and
#      names the runs that were not green, newer ones and those of later commits, and the commits that came after the cut;
#   2. creates release/vX.Y.0 at the commit of that run;
#   3. assembles the changelog and the upgrade notes (bin/changelog-assemble.sh);
#   4. marks the release as released in plan/README.md and the next planned one as active (--goal writes a row that is missing);
#   5. writes a draft of docs/qa/vX.Y.0.md, unless the cut already has one;
#   6. writes the text of the pull request to .cache/release/vX.Y.0/pull-request.md.
# It stages the files and stops: it commits, pushes and opens nothing. Open places are marked TODO(release); bin/pr-merge.sh refuses a
# release that still has one. --dry-run shows the run, the cut and the later commits and changes nothing.
# Nothing is overwritten: an earlier text of the pull request is kept under another name, an existing test definition stays.
# Environment: GITEA_URL, GITEA_OWNER, GITEA_REPO, GITEA_TOKEN (read access to issues and runs).
set -u

# shellcheck source=lib/common.sh
. "$(dirname "$0")/lib/common.sh"
# shellcheck source=lib/journal.sh
. "$(dirname "$0")/lib/journal.sh"
# shellcheck source=lib/review-authors.sh
. "$(dirname "$0")/lib/review-authors.sh"
# shellcheck source=lib/release-run.sh
. "$(dirname "$0")/lib/release-run.sh"

USAGE='Usage: bin/release-prepare.sh <vX.Y.0> [--run <id>] [--goal "<text>"] [--dry-run]'
OPEN='TODO(release)'
TABLE_ROW='^[|] v[0-9]+[.][0-9]+[.][0-9]+ [|]' # no backslash: awk -v would drop it

git_root() { git -C "$BASIC_ROOT" "$@"; }

# place_of <commit>: the newest commit of develop that holds exactly the files of this one. That can be a later one also for a commit of
# develop itself, because a revert brings back an earlier state: a run of A has tested C in A, B, C when C takes B back.
place_of() {
	local tree
	tree=$(awk -v commit="$1" '$1 == commit { print $2 }' "$WORK/trees")
	[ -n "$tree" ] || tree=$(commit_tree "$1") || return 1
	awk -v tree="$tree" '$2 == tree && !found { print $1; found = 1 } END { exit !found }' "$WORK/trees"
}

# taken_back <commit>: the newer commit of develop that went back to a state from before this commit of develop, and that state, as
# `<newer> <older>`; nothing when there is none. A release cut here would carry what develop has dropped. Only a return to exactly the same
# files shows; a revert between other changes does not.
taken_back() {
	awk -v commit="$1" '
		$1 == commit { reached = 1; next }
		!reached { if (!($2 in newer)) newer[$2] = $1; next }
		!found && $2 in newer { print newer[$2], $1; found = 1 }' "$WORK/trees"
}

# take_run <id>: sets CUT and RUN_ID when the run is a green full run of a commit on develop or of the same files; otherwise FULL_RUN_REASON
# says why not.
take_run() {
	gitea_api GET "$REPO/actions/runs/$1" >"$WORK/run.json" && full_run_jobs "$1" "$WORK/jobs.json" full_run_api ||
		die "Run $1 is not readable"
	local place back
	full_run_commit "$1" "$WORK/run.json" "$WORK/jobs.json" || return 1
	place=$(place_of "$FULL_RUN_COMMIT") || {
		FULL_RUN_REASON="run $1 tested ${FULL_RUN_COMMIT:0:12}, which is not on develop and holds other files than its commits"
		return 1
	}
	back=$(taken_back "$place") || die 'The history of develop is not readable'
	[ -z "$back" ] || {
		FULL_RUN_REASON="run $1 tested ${FULL_RUN_COMMIT:0:12}, but develop took that state back: ${back:0:12} holds the files of the older ${back:41:12} again"
		return 1
	}
	full_run_stands "$1" "$FULL_RUN_COMMIT" "$place" "$WORK" || {
		[ $? = 1 ] || die "The list of runs cannot be read back to run $1: $FULL_RUN_REASON"
		FULL_RUN_REASON="run $1 is green, but $FULL_RUN_REASON"
		return 1
	}
	RUN_ID=$1
	CUT=$place
}

# load_runs reads the states of develop with their trees, newest first, and the last nightly, manual and pull request runs. The first parents
# are what develop itself was: a hotfix that a back-merge brought in was never a state of develop.
load_runs() {
	local event
	git_root log --first-parent --format='%H %T' refs/remotes/origin/develop >"$WORK/trees" && cut -d ' ' -f 1 "$WORK/trees" >"$WORK/develop" ||
		die 'The history of develop is not readable'
	for event in schedule workflow_dispatch pull_request; do
		gitea_api GET "$REPO/actions/runs?event=$event&limit=$([ "$event" = pull_request ] && echo 50 || echo 30)" >"$WORK/$event.json" ||
			die "Runs of $event are not readable"
	done
}

# newest_run tries them in the order of their commits on develop, the newest commit first and its newest run first. The number of a run says
# nothing about its commit: a manual run of an old commit has a high one.
newest_run() {
	local kind id commit place
	# runs of other commits: the ones whose tree a commit of develop has stand at its place. Of the pull requests only green runs are asked for.
	jq -rs '[.[].workflow_runs // [] | .[] | select((.path // "") | startswith("ci.yml@")) | select(.event != "pull_request" or .conclusion == "success") | .head_sha] | unique[]' \
		"$WORK/schedule.json" "$WORK/workflow_dispatch.json" "$WORK/pull_request.json" >"$WORK/tested" || die 'The list of runs cannot be read'
	: >"$WORK/places"
	while read -r commit; do
		! place=$(place_of "$commit") || printf '%s %s\n' "$commit" "$place" >>"$WORK/places"
	done <"$WORK/tested"
	jq -rs --rawfile develop "$WORK/develop" --rawfile places "$WORK/places" '
		($develop | split("\n") | to_entries | map({key: .value, value: .key}) | from_entries) as $line
		| ($places | split("\n") | map(select(. != "") | split(" ") | {key: .[0], value: $line[.[1]]}) | from_entries) as $place
		| [.[].workflow_runs // [] | .[] | select((.path // "") | startswith("ci.yml@")) | .place = $place[.head_sha]
			| select(.event != "pull_request" or (.place != null and .conclusion == "success"))]
		| (map(select(.place == null) | .id) | if . == [] then empty else "beside " + (sort | map(tostring) | join(", ")) end),
			(map(select(.place != null)) | sort_by([.place, -.id])[] | if .event == "pull_request" then "pull \(.id)" else "run \(.id)" end)' \
		"$WORK/schedule.json" "$WORK/workflow_dispatch.json" "$WORK/pull_request.json" >"$WORK/ids" || die 'The list of runs cannot be read'
	while read -r kind id; do
		if [ "$kind" = beside ]; then
			info "  passed over: runs of commits that are not on develop: $id"
			continue
		fi
		take_run "$id" && return 0
		case "$kind $FULL_RUN_REASON" in
		'pull '*'does not prove a complete test'*) ;; # most runs of pull requests were never meant to be complete
		*) info "  passed over: $FULL_RUN_REASON" ;;
		esac
	done <"$WORK/ids"
	return 1
}

# update_table <goal>: the row of the release becomes `released`, and the next planned release becomes `active` when no other row is.
update_table() {
	local file="$BASIC_ROOT/plan/README.md"
	if ! grep -E "$TABLE_ROW" "$file" | grep -qF "| $VERSION |"; then
		[ -n "$1" ] || die "plan/README.md has no row for $VERSION; name its goal with --goal \"<text>\""
		GOAL=$1 awk -v version="$VERSION" -v row="$TABLE_ROW" '
			function add() { print "| " version " | " ENVIRON["GOAL"] " | " version " | planned |"; done = 1 }
			!done && $0 ~ row && / \| planned \|[ \t]*$/ { add() }
			!done && seen && $0 !~ row { add() }
			$0 ~ row { seen = 1 }
			{ print }
			END { if (!done) exit 1 }' "$file" >"$WORK/table" || die 'plan/README.md has no release table'
		cat "$WORK/table" >"$file"
	fi
	awk -v version="$VERSION" -v row="$TABLE_ROW" '
		NR == FNR { if ($0 ~ row && index($0, "| " version " |") != 1 && / \| active \|[ \t]*$/) active++; next }
		$0 ~ row && index($0, "| " version " |") == 1 { sub(/ \| (planned|active) \|[ \t]*$/, " | released |"); own = 1 }
		$0 ~ row && own && !active && / \| planned \|[ \t]*$/ { sub(/ \| planned \|[ \t]*$/, " | active |"); active = 1 }
		{ print }' "$file" "$file" >"$WORK/table" || die 'plan/README.md cannot be updated'
	cat "$WORK/table" >"$file"
}

# change_list: the first line of every added and changed fragment, before the assembly consumes them.
change_list() {
	local file name
	for file in "$BASIC_ROOT"/changelog.d/[0-9]*.added.md "$BASIC_ROOT"/changelog.d/[0-9]*.changed.md; do
		[ -f "$file" ] || continue
		name=${file##*/}
		printf '%s\t%s\n' "${name%%.*}" "$(grep -m 1 '[^[:space:]]' "$file" | sed -E 's/^[-*] //; s/^(.{160}[^ ]*) .*/\1 …/')"
	done | sort -n | awk -F '\t' '{ print "- #" $1 ": " $2 }'
}

# The starter publishes at 08:00 UTC or at the cut if it is earlier.
version_post() {
	[ ! -e "$BASIC_ROOT/.starter.lock" ] || return 0
	local series post file manifest cut published reminder
	series=${VERSION#v}
	series=${series%.0}
	post=version-${series/./-}
	file="fixtures/demo/starter/content/$post.de.md"
	manifest=fixtures/demo/starter/set.json
	if ! git_root cat-file -e "HEAD:$file" 2>/dev/null; then
		reminder="- $OPEN Add the missing version post in $file."
		if [ -f "$BASIC_ROOT/docs/qa/$VERSION.md" ]; then
			if ! grep -Fq -- "$reminder" "$BASIC_ROOT/docs/qa/$VERSION.md"; then
				printf '\n%s\n' "$reminder" >>"$BASIC_ROOT/docs/qa/$VERSION.md" || die 'Cannot append the reminder'
			fi
		else
			printf '%s\n' "$reminder" >>"$WORK/changes" || die 'Cannot write the reminder'
		fi
		return
	fi
	[ ! -L "$BASIC_ROOT/$manifest" ] || die "Refusing a symbolic link at $manifest"
	cut=$(date -u +%Y-%m-%dT%H:%M:%S+00:00)
	published="${cut%T*}T08:00:00+00:00"
	if [[ "$cut" < "$published" ]]; then published=$cut; fi
	jq -e --arg id "$post" --arg published "$published" '
		if ([.contents[] | select(.id == $id)] | length) != 1 then error("Expected one version post") end |
		(.contents[] | select(.id == $id) | .publishedAt) = $published
	' "$BASIC_ROOT/$manifest" >"$WORK/starter.json" || die "Cannot set the cut date for $post"
	if ! jq -e --arg id "$post" --arg published "$published" '.contents[] | select(.id == $id) | .publishedAt == $published' "$BASIC_ROOT/$manifest" >/dev/null; then
		cat "$WORK/starter.json" >"$BASIC_ROOT/$manifest" || die "Cannot write $manifest"
	fi
}

# test_definition: the frame of docs/qa/README.md with what the release changed.
test_definition() {
	cat <<EOF
# Test Definition $VERSION · $OPEN name of the release

Release issue: #$ISSUE · Environment: Stage of the starter (\`DOCKER_MODE=staging\`), after \`release.yml\` has rolled the tag out. Scope is the [${VERSION#v} changelog](../../CHANGELOG.md); rules in [the test-definition rules](README.md).

## Pre-check

- Record the tested SHA, environment and CI links on #$ISSUE. Current Chromium, 390/1024/1440 px, light and dark. Every journey starts at the public start page or the admin dashboard and follows visible controls.

## Changes to cover

$OPEN: turn each line into a case of Part B or C, or name its automated evidence at the end. Then delete this section.

$(cat "$WORK/changes")

## Part A · Where Things Are in the Code

| Area | Address | Evidence |
|---|---|---|
| $OPEN | | |

## Part B · Interface Acceptance on Stage

### T-10 · $OPEN title (#issue)

1. $OPEN steps, from the start page.
2. Expected: $OPEN what a person sees.

- Evidence: screenshots at 390 and 1440 px, light and dark.

## Part C · API Acceptance

\`bin/http-check.sh stage\` runs the [HTTP collection](../api/http/README.md) and reports the counts and the cases by name.

## Regression (Patch Releases)

- $OPEN: the cases that a patch release repeats.

## Automated Evidence (Do Not Repeat)

| Subject | Evidence |
|---|---|
| All suites on three database engines, browser journeys, screenshots and build-out conformance | Full run [$RUN_ID]($RUN_URL) on \`${CUT:0:12}\` |
EOF
}

# section_entries <file>: the number of list entries or notes in the section of this version.
section_entries() {
	awk -v head="## [${VERSION#v}]" -v mark="$2" 'index($0, head) == 1 { on = 1; next } on && /^## / { exit } on && index($0, mark) == 1 { n++ } END { print n + 0 }' "$1"
}

# outsiders <ci.yml>: the jobs that belong to an ordinary pull request or to the night only, one shell pattern per line. Their `if:` asks for
# one event (`github.event_name == …`); a full run leaves them out, so such a job is no gap. A matrix value becomes `*`.
outsiders() {
	awk '
		function flush() { if (name != "" && one) print name; name = ""; one = 0 }
		/^[^ #]/ || /^  [A-Za-z0-9_-]+:$/ { flush() }
		/^    name: / { name = substr($0, 11); gsub(/[$][{][{][^}]*[}][}]/, "*", name) }
		/^    if: / && index($0, "github.event_name == ") { one = 1 }
		END { flush() }' "$1"
}

# run_gaps: what a reader must know about the named run, namely full runs that were not green, newer ones and those of later commits, and
# its own jobs that did not run. Skipped jobs that belong to an ordinary pull request or to the night
# only are left out, as the pipeline of the cut says.
run_gaps() {
	local id state commit job pattern which
	git_root rev-list "$CUT..refs/remotes/origin/develop" >"$WORK/later" || die 'The history of develop is not readable'
	full_run_newer "$RUN_ID" - "$WORK/later" "$WORK/schedule.json" "$WORK/workflow_dispatch.json" "$WORK/runs-tested.json" >"$WORK/newer" || die "The list of runs cannot be read back to run $RUN_ID"
	while read -r id state commit _; do
		[ "$id" -gt "$RUN_ID" ] && which='A newer full run' || which='A full run of a later commit'
		echo "- $which was not green: [$id](${RUN_URL%/*}/$id) ended with $state on \`$commit\`. $OPEN: the cause, and why it does not concern the cut."
	done <"$WORK/newer"
	git_root show "$CUT:.gitea/workflows/ci.yml" >"$WORK/ci.yml" 2>/dev/null && outsiders "$WORK/ci.yml" >"$WORK/outsiders" || die "ci.yml of $CUT is not readable"
	jq -r '.jobs[] | select(.conclusion == "skipped") | .name' "$WORK/jobs.json" >"$WORK/other" ||
		die "The jobs of run $RUN_ID are not readable"
	: >"$WORK/skipped"
	while IFS= read -r job; do
		while IFS= read -r pattern; do
			# shellcheck disable=SC2254 # a pattern on purpose
			case "$job" in $pattern) continue 2 ;; esac
		done <"$WORK/outsiders"
		printf '%s\n' "$job" >>"$WORK/skipped"
	done <"$WORK/other"
	[ ! -s "$WORK/skipped" ] || echo "- Jobs that did not run in the full run: $(paste -sd ',' - <"$WORK/skipped" | sed 's/,/, /g')."
}

# keep_earlier <file>: a draft of an earlier preparation holds what a person wrote; it moves to <name>.earlier-<n>.md.
keep_earlier() {
	local n=1
	[ -e "$1" ] || [ -L "$1" ] || return 0
	while [ -e "${1%.md}.earlier-$n.md" ] || [ -L "${1%.md}.earlier-$n.md" ]; do n=$((n + 1)); done
	mv "$1" "${1%.md}.earlier-$n.md" || return 1
	info "The earlier text of the pull request is kept: ${1%.md}.earlier-$n.md"
}

pull_request_text() {
	local log tested=''
	[ "$FULL_RUN_COMMIT" = "$CUT" ] || tested=" (it ran on ${FULL_RUN_COMMIT:0:12}, which has the same tree)"
	log=$(AI_LOG_DIR="$BASIC_ROOT/ai-log" journal_list 2>/dev/null | tr '\0' '\n' | sed 's#.*/##' | grep '^[0-9]*-[0-9]*-' | sort | tail -n 1)
	cat <<EOF
Release $VERSION, cut from \`develop\` at ${CUT:0:12} on $(date +%Y-%m-%d). Release issue #$ISSUE, milestone $VERSION.

## What is in the release

- $OPEN: three to eight lines that name what a visitor, an operator or a build-out gets.

\`CHANGELOG.md\`, section ${VERSION#v}, holds $(section_entries "$BASIC_ROOT/CHANGELOG.md" '- ') entries; \`UPGRADING.md\` holds $(section_entries "$BASIC_ROOT/UPGRADING.md" '### ') upgrade notes.

## Not in the release

- $LATER commit(s) that reached \`develop\` after the cut. They belong to the next release.

## Evidence

- The full run $RUN_URL is green on the cut ${CUT:0:12}$tested. The commits after the cut change release files only, so the jobs that such a file cannot break name this run instead of repeating it (#2611). Documentation, secrets scan, all self-tests, Licenses and Audit run on this head.
$(cat "$WORK/gaps")
- \`docs/qa/$VERSION.md\` is the test definition for Stage; \`plan/README.md\` marks $VERSION as released.
- $OPEN: the test tag and what the build-outs reported before the cut.

## Security

### Threats

$OPEN: new input and output of this release, from the section Security of the changelog.

### Countermeasures

$OPEN: what holds against them, with the issue.

| Security-R | Test | Evidence |
|---|---|---|
| R-14-02 the released code passed the complete pipeline | Full run of the cut | $RUN_URL |

Refs #$ISSUE

Full-Run: $RUN_URL
AI-Log: ai-log/${log:-$OPEN}
EOF
}

main() {
	local dry=0 goal='' wanted='' branch text path loose
	VERSION=''
	while [ $# -gt 0 ]; do
		case "$1" in
		--dry-run) dry=1 ;;
		--run | --goal)
			[ $# -ge 2 ] && [ -n "$2" ] || die "$USAGE"
			[ "$1" = --run ] && wanted=$2 || goal=$2
			shift
			;;
		-*) die "$USAGE" ;;
		*)
			[ -z "$VERSION" ] || die "$USAGE"
			VERSION=$1
			;;
		esac
		shift
	done
	printf '%s' "$VERSION" | grep -qE '^v[0-9]+\.[0-9]+\.0$' || die "$USAGE"
	case "$wanted" in *[!0-9]*) die "$USAGE" ;; esac
	case "$goal" in *'|'* | *$'\n'*) die 'The goal is one table cell: no line break and no |' ;; esac
	require_cmd git jq curl awk
	branch="release/$VERSION"
	REPO=$(gitea_repo_path)
	WORK=$(mktemp -d "${TMPDIR:-/tmp}/release-prepare.XXXXXX") || die 'no temporary directory'
	trap 'rm -rf "$WORK"' EXIT

	[ -z "$(git_root status --porcelain --untracked-files=no)" ] || die 'The checkout has uncommitted changes'
	# An untracked fragment would survive the switch, enter the release and be deleted by the assembly; an untracked history, index or plan
	# would be overwritten. An ignored one as well.
	loose=$(git_root ls-files --others -- 'changelog.d/*.md' 'upgrading.d/*.md' "docs/qa/$VERSION.md" CHANGELOG.md UPGRADING.md plan/README.md fixtures/demo/starter/set.json \
		docs/extension-points/index.md docs/api/topics/index.md &&
		git_root ls-files --others --exclude-standard -- changelog.d upgrading.d docs/qa docs/extension-points docs/api/topics) ||
		die 'The untracked files are not readable'
	[ -z "$loose" ] || die "The checkout has untracked release files. Commit them on develop or move them away first: $(printf '%s\n' "$loose" | sort -u | paste -sd ',' - | sed 's/,/, /g')"
	git_root fetch -q --tags origin '+refs/heads/main:refs/remotes/origin/main' '+refs/heads/develop:refs/remotes/origin/develop' ||
		die 'git fetch origin failed'
	! git_root rev-parse -q --verify "refs/heads/$branch" >/dev/null || die "The branch $branch exists already"
	[ -z "$(git_root ls-remote --heads origin "$branch")" ] || die "The branch $branch exists on the server already"

	RUN_ID='' CUT=''
	load_runs
	if [ -n "$wanted" ]; then
		take_run "$wanted" || die "$FULL_RUN_REASON"
	else
		info 'Looking for the newest commit of develop with a green full run'
		newest_run || die 'No green full run of develop found. Repair the nightly run or start a manual run of ci.yml on develop first'
	fi
	RUN_URL="$(gitea_url)/${REPO#/repos/}/actions/runs/$RUN_ID"
	git_root merge-base --is-ancestor refs/remotes/origin/main "$CUT" ||
		die "main holds commits that the cut ${CUT:0:12} lacks. Finish the back-merge into develop, then start a full run there"
	LATER=$(git_root rev-list --count "$CUT..refs/remotes/origin/develop")
	info "Cut of $VERSION: ${CUT:0:12} $(git_root show -s --format='%s' "$CUT")"
	info "Full run: $RUN_URL"
	info "Not in the release, $LATER commit(s) that came later:"
	git_root log --format='  %h %s' "$CUT..refs/remotes/origin/develop" >&2
	# before anything changes: a list that cannot be read must stop the preparation, not shorten the text
	run_gaps >"$WORK/gaps"

	gitea_list "$REPO/issues?state=open&type=issues&milestones=$VERSION" >"$WORK/issues.json" || die 'The open issues are not readable'
	ISSUE=$(jq -r --arg v "$VERSION" '
		[.[] | select(.title == "Release " + $v or ((.title // "") | startswith("Release " + $v + " "))) | .number] | if length == 1 then .[0] else empty end' "$WORK/issues.json")
	[ -n "$ISSUE" ] || die "No single open issue \"Release $VERSION\" in milestone $VERSION; create the milestone and the issue first"
	if [ "$dry" = 1 ]; then
		info "Dry run: nothing changed. Release issue #$ISSUE"
		return 0
	fi

	# without the option Git silently overwrites an ignored file that the cut versions
	git_root switch -q --no-overwrite-ignore -c "$branch" "$CUT" || die "The branch $branch cannot be created"
	change_list >"$WORK/changes"
	[ ! -L "$BASIC_ROOT/docs/qa/$VERSION.md" ] || die "Refusing a symbolic link at docs/qa/$VERSION.md"
	version_post
	"$(dirname "$0")/changelog-assemble.sh" "$VERSION" || die "The assembly failed; remove the branch $branch after repairing the cause"
	update_table "$goal"
	if [ -e "$BASIC_ROOT/docs/qa/$VERSION.md" ]; then
		info "docs/qa/$VERSION.md exists already and keeps its cases"
	else
		mkdir -p "$BASIC_ROOT/docs/qa" && test_definition >"$BASIC_ROOT/docs/qa/$VERSION.md" || die 'The test definition cannot be written'
	fi
	text="$BASIC_ROOT/.cache/release/$VERSION/pull-request.md"
	mkdir -p "${text%/*}" && keep_earlier "$text" && pull_request_text >"$text" || die 'The text of the pull request cannot be written'

	for path in CHANGELOG.md UPGRADING.md fixtures/demo/starter/set.json changelog.d upgrading.d docs/extension-points/index.md docs/api/topics/index.md "docs/qa/$VERSION.md" plan/README.md; do
		# a folder whose last fragment was consumed is gone, but its files are still in the index
		[ -e "$BASIC_ROOT/$path" ] || [ -n "$(git_root ls-files -- "$path")" ] || continue
		git_root add -A -- "$path" || die "git add $path failed"
	done
	[ -z "$(git_root diff --name-only)" ] || die 'The preparation changed a file that is no release file'
	git_root diff-index --cached --no-renames --raw -z HEAD >"$WORK/raw" && release_paths "$WORK" "$VERSION" ||
		die 'The preparation changed a file that is no release file'

	info ''
	info "Prepared on $branch, staged and not committed. Next:"
	info "  1. Fill in the places marked $OPEN: grep -n '$OPEN' docs/qa/$VERSION.md ${text#"$BASIC_ROOT"/}"
	info "  2. Commit, push and open the pull request into main with ${text#"$BASIC_ROOT"/}"
	info "  3. bin/release-assign.sh $VERSION, then again with --apply"
}

# The branch switch may replace this file while bash still reads it, so everything above is parsed before main starts.
main "$@"
exit $?
