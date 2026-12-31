#!/bin/bash
# Local check chain (plan/10-foundation/10-tooling.md R-10-19; job names from plan/10-foundation/14-pipeline.md).
# Usage: bin/check/run.sh [--fast|--all|--audit]
#   no option    full jobs of affected areas, before the PR (#627)
#   --fast       affected-file checks, about 30 seconds on a warm cache
#   --all        everything, including licenses, build, e2e and visual
#   --audit      network-dependent audits (composer audit, npm audit, licenses)
# Each check is a script bin/check/<job>.sh; if its subject is missing, it reports `SKIP <job>: <reason>` and ends with 0.
# If the script itself is missing, that is only a SKIP ("arises in step N") if its subject is also still missing;
# missing mandatory scripts from step 10 and missing scripts for an existing backend, frontend or stack are red.
# At the end come green, red and skipped. CHECK_DIR overrides the directory of the job scripts (tests),
# BASIC_ROOT the repository. Exit 1 if a check is red.
set -u

CHECK_DIR=${CHECK_DIR:-$(cd "$(dirname "$0")" && pwd)}
BASIC_ROOT=${BASIC_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}
MODE=full
case "${1:-}" in
'') ;;
--fast) MODE=fast ;;
--all) MODE=all ;;
--audit) MODE=audit ;;
*)
	echo "Usage: bin/check/run.sh [--fast|--all|--audit]" >&2
	exit 2
	;;
esac
export CHECK_MODE=$MODE BASIC_ROOT
[ "$MODE" != all ] || export CHECK_MODE=full
. "$(dirname "$0")/affected.sh"
. "$(dirname "$0")/../lib/resource-gate.sh"
unset CHECK_FILES

# any_file <paths…> returns 0 if one of the paths exists; each pattern counts on its own (a pattern that does not match
# stays unexpanded and does not exist).
any_file() {
	local f
	for f in "$@"; do [ -e "$f" ] && return 0; done
	return 1
}

# subject_present <job> returns 0 if the subject of the job exists in the repository.
subject_present() {
	case "$1" in
	backend-*) [ -f "$BASIC_ROOT/backend/composer.json" ] ;;
	frontend-* | visual) [ -f "$BASIC_ROOT/frontend/package.json" ] ;;
	license-check) [ -f "$BASIC_ROOT/backend/composer.json" ] || [ -f "$BASIC_ROOT/frontend/package.json" ] ;;
	e2e) any_file "$BASIC_ROOT"/docker-compose*.yml "$BASIC_ROOT"/compose*.yml || [ -d "$BASIC_ROOT/docker" ] ;;
	*) return 0 ;;
	esac
}

# Job:step in which the script arises:modes
JOBS='secret-scan:10:full,fast,all
scripts:10:full,fast,all
ai-log:10:full,all
docs-lint:10:full,fast,all
backend-quality:11:full,fast,all,audit
frontend-quality:12:full,fast,all,audit
backend-test:11:full,all
frontend-test:12:full,all
license-check:11:all,audit
e2e:13:all
visual:13:all'

green='' red='' skipped=''
log=$(mktemp "${TMPDIR:-/tmp}/basic-check.XXXXXX")
trap 'rm -f "$log" "${CHECK_FILES:-}"' EXIT
case "$MODE" in full | fast)
	CHECK_FILES=$(mktemp "${TMPDIR:-/tmp}/basic-affected.XXXXXX") || exit 1
	export CHECK_FILES
	affected_collect || exit 1
;; esac
skipped_areas=''
for entry in $JOBS; do
	job=${entry%%:*}
	rest=${entry#*:}
	step=${rest%%:*}
	modes=${rest#*:}
	case ",$modes," in *",$MODE,"*) ;; *) continue ;; esac
	if [ -n "${CHECK_FILES:-}" ]; then
		area=$job
		case "$job" in backend-*) area=backend ;; frontend-*) area=frontend ;; esac
		kind=$area
		[ "$MODE:$area" != fast:backend ] || kind=php
		affected_files "$kind" all
		if [ "${#files[@]}" -eq 0 ]; then
			case " $skipped_areas " in *" $area "*) ;; *) echo "SKIP $area: no affected files"; skipped_areas="$skipped_areas $area" ;; esac
			skipped="$skipped $job"
			continue
		fi
	fi
	script="$CHECK_DIR/$job.sh"
	if [ ! -f "$script" ]; then
		if [ "$step" -le 10 ]; then
			echo "RED $job: mandatory script bin/check/$job.sh is missing"
			red="$red $job"
		elif subject_present "$job"; then
			echo "RED $job: subject present, but bin/check/$job.sh is missing (step $step)"
			red="$red $job"
		else
			echo "SKIP $job: script arises in step $step"
			skipped="$skipped $job"
		fi
		continue
	fi
	resource_gate "check/$job" || exit 1
	echo "== $job"
	"${CHECK_SHELL:-bash}" "$script" 2>&1 | tee "$log"
	rc=${PIPESTATUS[0]}
	if [ "$rc" -ne 0 ]; then
		red="$red $job"
	elif grep -qE "^SKIP $job:" "$log"; then
		skipped="$skipped $job"
	else
		green="$green $job"
	fi
done
echo
echo "Green:${green:- –}"
echo "Red:${red:- –}"
echo "Skipped:${skipped:- –}"
[ -z "$red" ]
