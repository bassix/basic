#!/bin/bash
# basic · job `Release · Proof` of ci.yml (#2611, docs/ci.md "Release pull request"): was this run complete, and did every job succeed?
# Green only when ci-scope.sh says that this run tests everything, whatever changed, and every job in `needs` of the job ended with success.
# `skipped` counts only for a job that is off in this run: by its repository variable, or because it belongs to the night (SWITCHED_OFF). Everything else is red and names the jobs.
# Environment: NEEDS_JSON (`toJSON(needs)`), SWITCHED_OFF (job ids, space-separated) and the inputs of ci-scope.sh. Needs node.
set -u
red() {
	echo "::error::$1"
	exit 1
}
cd "$(dirname "$0")/../.." || red 'the repository root is not readable'
scope=$(.gitea/scripts/ci-scope.sh complete 2>&1) || red "this run is not complete: $scope"
# The list comes from the workflow, so a job without a reported result is noticed as well.
needs=$(sed -n '/^  release-proof:$/,/^    steps:$/s/^    needs: \[\(.*\)\]$/\1/p' .gitea/workflows/ci.yml)
[ -n "$needs" ] || red 'ci.yml names no job that the proof needs'
bad=$(node -e '
	const results = JSON.parse(process.env.NEEDS_JSON), off = process.env.SWITCHED_OFF.split(" ");
	const jobs = process.argv[1].split(/,\s*/).map((job) => [job, results[job]?.result ?? "no result"]);
	const passes = ([job, result]) => result === "success" || (result === "skipped" && off.includes(job));
	console.log(jobs.filter((job) => !passes(job)).map(([job, result]) => `${job} (${result})`).join(", "));' "$needs" 2>/dev/null) ||
	red 'the results of the jobs are not readable'
[ -z "$bad" ] || red "these jobs did not succeed: $bad"
off=$(echo $SWITCHED_OFF)
echo "complete run, every job succeeded: $scope${off:+. Switched off in this run: $off}"
