# shellcheck shell=bash
# The full run that a release relies on (#2611, docs/release.md "The full run of the cut").
# Used by .gitea/scripts/release-cover.sh (the jobs of a release pull request), bin/pr-merge.sh (the merge) and bin/release-prepare.sh (the
# cut). Whether a run was complete is decided inside the run: the job `Release · Proof` of ci.yml is green only when every job of a complete
# run succeeded (.gitea/scripts/release-proof.sh). Outside of the run there is one question left: is this run of ci.yml green, with that job
# in its newest attempt, and which commit did it test? An answer that cannot be read means no.
# A function that says no sets FULL_RUN_REASON and returns 1; full_run_named returns 2 when a run is named wrongly.
FULL_RUN_REASON=''
FULL_RUN_PROOF='Release · Proof'

# full_run_named <file with the description>: sets FULL_RUN_ID from the one line `Full-Run: <number or address of the run>`. The file holds
# the decoded description and nothing else of the pull request.
full_run_named() {
	local lines
	FULL_RUN_ID=''
	lines=$(tr -d '\r' <"$1" | grep '^Full-Run:') || {
		FULL_RUN_REASON='the description names no full run of the cut (line "Full-Run: <address of the run>")'
		return 1
	}
	[ "$(printf '%s\n' "$lines" | grep -c .)" = 1 ] || {
		FULL_RUN_REASON='the description names more than one full run'
		return 2
	}
	FULL_RUN_ID=$(printf '%s\n' "$lines" | sed -nE 's#^Full-Run: *(https?://[^ ]*/actions/runs/)?([0-9]+)/?[[:space:]]*$#\2#p')
	[ -n "$FULL_RUN_ID" ] || {
		FULL_RUN_REASON='the line Full-Run of the description holds no run number'
		return 2
	}
}

# full_run_api <path below the repository> <file>: one answer of the API for full_run_jobs. Needs gitea_api with REPO.
full_run_api() { gitea_api GET "$REPO/$1" >"$2" </dev/null; }

# full_run_jobs <run id> <file> <get…>: all pages of the jobs of a run as one answer in <file>; `<get…> <path> <file>` reads one. A run has
# more jobs than a page of the API holds (50). A list that does not come together stays empty or short in <file>, and whoever reads it
# refuses it: a page that is not readable, another total on a later page, an empty page before the total. A job without an id or with an id that
# came before, on the same page or on an earlier one, could stand in for a missing job: the list is then empty. Fails only when a page cannot be
# read from the API. Needs node.
full_run_jobs() {
	local id=$1 file=$2 page=1 state
	shift 2
	rm -f "$file".page*
	: >"$file"
	while [ "$page" -le 10 ]; do
		"$@" "actions/runs/$id/jobs?limit=50&page=$page" "$file.page$page" || return 1
		# exit 0: the list is as complete as it gets; 3: ask for the next page
		state=0
		node -e '
			const [file, last] = process.argv.slice(1), fs = require("node:fs");
			const jobs = [], seen = new Set();
			let total;
			pages: for (let page = 1; page <= Number(last); page++) {
				const answer = JSON.parse(fs.readFileSync(`${file}.page${page}`, "utf8"));
				if (page === 1) total = answer.total_count;
				else if (answer.total_count !== total) break;
				for (const job of answer.jobs) {
					if (!Number.isInteger(job.id) || seen.has(job.id)) {
						jobs.length = 0;
						break pages;
					}
					seen.add(job.id);
					jobs.push(job);
				}
				if (page === Number(last) && answer.jobs.length && jobs.length < total) process.exitCode = 3;
			}
			fs.writeFileSync(file, JSON.stringify({ jobs, total_count: total }));' "$file" "$page" 2>/dev/null || state=$?
		[ "$state" = 3 ] || break
		page=$((page + 1))
	done
	rm -f "$file".page*
}

# full_run_commit <run id> <run JSON> <jobs JSON>: sets FULL_RUN_COMMIT to the commit that this green and complete run tested. Both answers
# are parsed as a whole, so a cut-off one never counts. Needs node, which every job that asks has; without it the answer is no.
full_run_commit() {
	local answer
	FULL_RUN_COMMIT=''
	answer=$(node -e '
		const [id, runFile, jobsFile, proof] = process.argv.slice(1);
		const read = (file) => JSON.parse(require("node:fs").readFileSync(file, "utf8"));
		const verdict = () => {
			const run = read(runFile), { jobs, total_count: total } = read(jobsFile);
			if (String(run.id) !== id || !/^[0-9a-f]{40}$/.test(run.head_sha) || !Number.isInteger(run.run_attempt)) throw new Error("run");
			if (!run.path.startsWith("ci.yml@")) return `run ${id} belongs to the workflow ${run.path}, not to ci.yml`;
			if (run.status !== "completed" || run.conclusion !== "success") return `run ${id} is not green (${run.status}, ${run.conclusion || "no result"})`;
			if (!jobs.length || jobs.length !== total) return `the list of jobs of run ${id} is not complete`;
			const own = jobs.filter((job) => job.name === proof);
			const green = own.length === 1 && own.every((job) => job.run_id === run.id && job.run_attempt === run.run_attempt &&
				job.head_sha === run.head_sha && job.status === "completed" && job.conclusion === "success");
			return green ? `commit ${run.head_sha}` : `run ${id} does not prove a complete test: its job "${proof}" is not green or missing`;
		};
		console.log(verdict());' "$1" "$2" "$3" "$FULL_RUN_PROOF" 2>/dev/null) || answer="run $1 is not readable (or node is not installed)"
	case "$answer" in
	'commit '*) FULL_RUN_COMMIT=${answer#commit } ;;
	*)
		FULL_RUN_REASON=$answer
		return 1
		;;
	esac
}

# commit_tree <commit>: the tree of a commit, from this clone or from the API, because the head of another branch need not be in the clone.
# Two commits with the same tree hold the same files, so a full run of one has tested the other (#3068). Needs jq and gitea_api with REPO.
commit_tree() {
	local tree
	printf '%s' "$1" | grep -qE '^[0-9a-f]{40}$' || return 1
	tree=$(git -C "$BASIC_ROOT" rev-parse -q --verify "$1^{tree}" 2>/dev/null) ||
		tree=$(gitea_api GET "$REPO/git/commits/$1" 2>/dev/null </dev/null | jq -r --arg c "$1" 'select(.sha == $c) | .commit.tree.sha // empty' 2>/dev/null)
	printf '%s' "$tree" | grep -qE '^[0-9a-f]{40}$' || return 1
	printf '%s\n' "$tree"
}

# same_tree <commit> <commit>: both hold the same files. A tree that cannot be read is never the same.
same_tree() {
	local first second
	[ "$1" != "$2" ] || return 0
	first=$(commit_tree "$1") && second=$(commit_tree "$2") && [ "$first" = "$second" ]
}

# full_run_newer <run id> <commit | -> <file with later commits> <file with API answers>…: one line "<id> <state> <commit> <event>" for every
# nightly or manual run (and of pull requests with FULL_RUN_PULLS=1) of ci.yml that has ended, is not green and is newer than the named one, by its number or because it tested one of the later
# commits; with a commit only the runs of that commit. Needs jq. An answer lists the newest runs first and may leave out older ones. An empty
# answer, one that does not reach back to the named run, and answers that do not hold that run at all are errors, because a red run could hide.
full_run_newer() {
	local id=$1 commit=$2 later=$3
	shift 3
	jq -rs --argjson id "$id" --arg commit "$commit" --rawfile later "$later" --argjson files $# --arg pulls "${FULL_RUN_PULLS:-}" '
		def reaches_back: (.workflow_runs // []) as $runs | .total_count != null and (.total_count <= ($runs | length) or any($runs[]; .id <= $id));
		if length == $files and all(.[]; reaches_back) and any(.[].workflow_runs[]?; .id == $id) then .
			else error("the list of runs does not reach back to run \($id)") end
		| ($later | split("\n")) as $commits
		| [.[].workflow_runs // [] | .[]
		| select((.id > $id or (.head_sha | IN($commits[]))) and ((.path // "") | startswith("ci.yml@")) and (.event == "schedule" or .event == "workflow_dispatch" or ($pulls == "1" and .event == "pull_request"))
			and .status == "completed" and .conclusion != "success" and ($commit == "-" or .head_sha == $commit))]
		| unique_by(.id) | sort_by(-.id)[] | "\(.id) \(.conclusion) \(.head_sha[:12]) \(.event)"' "$@"
}

# full_run_red_since <run id> <commit> <scratch file> <file with API answers>…: the newest full run of the same commit that is newer than the
# named one, in which a job failed, `<id> (<job> failed)`; nothing when there is none. The jobs are read, because the server reports a
# cancelled run as cancelled although a job had failed. A run of a pull request says nothing when its proof was skipped, because it was an
# ordinary one. With any other result of the proof it counts like the others, and a failed proof is a failure of its own: it is red when a
# required job was skipped (#3068). Needs jq, node and gitea_api with REPO; fails when an answer is not readable or not complete.
full_run_red_since() {
	local newer id event jobs=$3 job
	newer=$(FULL_RUN_PULLS=1 full_run_newer "$1" "$2" /dev/null "${@:4}") || return 1
	while read -r id _ _ event; do
		[ -n "$id" ] || continue
		full_run_jobs "$id" "$jobs" full_run_api && job=$(jq -rs --arg event "$event" --arg proof "$FULL_RUN_PROOF" '
			if length == 1 and (.[0].jobs | length) > 0 and .[0].total_count == (.[0].jobs | length) then .[0].jobs else error("the list of jobs is not complete") end
			| if $event != "pull_request" or any(.[]; .name == $proof and .conclusion != "skipped") then . else [] end
			| [.[] | select(.conclusion == "failure") | .name][0] // ""' "$jobs") || return 1
		[ -z "$job" ] || {
			printf '%s (%s failed)\n' "$id" "$job"
			return 0
		}
	done <<<"$newer"
}

# full_run_stands <run id> <tested commit> <commit> <folder>: no newer full run of these files is red. The two commits hold the same files, so
# a red run of either one counts, whatever started it: the night, a person or a pull request. The runs are asked for by commit, because that
# answer holds every kind. bin/release-prepare.sh and bin/pr-merge.sh both decide here, so the merge never refuses what the preparation
# chose (#3068). Otherwise FULL_RUN_REASON says why not: 1 for a red run, 2 for an answer that cannot be read. The answers stay in the folder
# as runs-tested.json and runs-same.json. Needs jq, node and gitea_api with REPO.
full_run_stands() {
	local id=$1 tested=$2 same=$3 dir=$4 commit red
	gitea_api GET "$REPO/actions/runs?head_sha=$tested&limit=50" >"$dir/runs-tested.json" && cp "$dir/runs-tested.json" "$dir/runs-same.json" &&
		{ [ "$tested" = "$same" ] || gitea_api GET "$REPO/actions/runs?head_sha=$same&limit=50" >"$dir/runs-same.json"; } || {
		FULL_RUN_REASON="the runs of ${tested:0:12} and ${same:0:12} are not readable"
		return 2
	}
	for commit in "$tested" "$same"; do
		red=$(full_run_red_since "$id" "$commit" "$dir/newer.json" "$dir/runs-tested.json" "$dir/runs-same.json") || {
			FULL_RUN_REASON="the runs of ${commit:0:12} are not readable back to run $id"
			return 2
		}
		[ -z "$red" ] || {
			FULL_RUN_REASON="a newer full run of the same files is red: $red"
			return 1
		}
	done
}
