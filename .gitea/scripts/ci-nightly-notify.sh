#!/bin/bash
# Reader of the nightly full run (#1297, docs/ci.md "Nightly notification"): keeps one standing issue "Nightly CI red".
# Usage: .gitea/scripts/ci-nightly-notify.sh
# Environment: NEEDS_JSON (`toJSON(needs)` of the job), RUN_URL, GITHUB_TOKEN (the run token, job permission
# `issues: write`) or CI_NOTIFY_TOKEN (optional repository secret that replaces it), GITHUB_API_URL, GITHUB_SERVER_URL,
# GITHUB_REPOSITORY.
#
# Report failures and cancellations. The six scheduled parts must also be present and successful.
# A missing or skipped part must turn the night red even after successful notification. Otherwise close the
# issue if it is open. The token and response bodies are never printed, only HTTP statuses. A red night with an unwritable
# issue fails this job (so the failure is loud); a green night never fails because of the notifier.
set -u

title="Nightly CI red"
token=${CI_NOTIFY_TOKEN:-${GITHUB_TOKEN:-}}
api=${GITHUB_API_URL:-${GITHUB_SERVER_URL:-}/api/v1}
api=${api%/}
repo=${GITHUB_REPOSITORY:-}
run_url=${RUN_URL:-}
failed=$(python3 -c 'import json,sys
needs=json.loads(sys.argv[1])
required={"build-out-conformance", "build-out-conformance-acme", "e2e-german", "e2e-german-only", "e2e-german-layout", "e2e-german-site"}
results={job: data.get("result", "missing") for job,data in needs.items()}
for job in required:
    results.setdefault(job, "missing")
print(", ".join(sorted(f"{job} ({result})" for job,result in results.items()
    if result != "success" and (job in required or result != "skipped"))))
sys.exit(1 if any(results[job] != "success" for job in required) else 0)' "${NEEDS_JSON:-}")
status=$?
if [ "$status" -ne 0 ] && [ -z "$failed" ]; then
	echo "::error title=Nightly notify::Could not read the job results."
	exit 1
fi
tmp=$(mktemp -d) || exit 1
trap 'rm -rf "$tmp"' EXIT
# The token goes through a header file, never into the process list.
printf 'Authorization: token %s\n' "$token" >"$tmp/auth"

# call METHOD PATH [BODY]: HTTP status on stdout, the body in $tmp/out.
call() {
	local data=()
	[ $# -lt 3 ] || data=(-H 'Content-Type: application/json' --data "$3")
	curl --silent --max-time 20 --retry 2 -o "$tmp/out" -w '%{http_code}' -X "$1" -H "@$tmp/auth" \
		"${data[@]}" "$api/repos/$repo$2" 2>/dev/null || echo curl-failed
}
json() { python3 -c 'import json,sys; print(json.dumps({sys.argv[1]: sys.argv[2]} if len(sys.argv)==3 else {sys.argv[1]: sys.argv[2], sys.argv[3]: sys.argv[4]}))' "$@"; }

# The number of the open standing issue (empty when none).
code=$(call GET "/issues?state=open&type=issues&q=Nightly%20CI%20red&limit=50")
number=''
if [ "$code" = 200 ]; then
	number=$(python3 -c 'import json,sys
for i in json.load(open(sys.argv[1])):
    if i.get("title")==sys.argv[2] and not i.get("pull_request"):
        print(i["number"]); break' "$tmp/out" "$title" 2>/dev/null)
else
	echo "::warning title=Nightly notify::The issue list could not be read (HTTP $code)."
	[ -n "$failed" ] || exit 0
fi

if [ -n "$failed" ]; then
	text="The nightly full run is red: $run_url
Failed jobs: $failed"
	if [ -n "$number" ]; then
		code=$(call POST "/issues/$number/comments" "$(json body "$text")")
	else
		code=$(call POST "/issues" "$(json title "$title" body "$text")")
	fi
	case $code in
	2*) echo "nightly-notify: reported the red run (jobs: $failed)"; exit "$status" ;;
	esac
	echo "::error title=Nightly notify::The issue could not be written (HTTP $code). The run token needs write access to issues; otherwise add the repository secret CI_NOTIFY_TOKEN (a token with issue write access)."
	exit 1
fi

if [ -n "$number" ]; then
	call POST "/issues/$number/comments" "$(json body "The nightly full run is green again: $run_url")" >/dev/null
	code=$(call PATCH "/issues/$number" "$(json state closed)")
	echo "nightly-notify: green again, closed issue $number (HTTP $code)"
else
	echo "nightly-notify: green, no open issue"
fi
exit 0
