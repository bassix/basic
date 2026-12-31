#!/bin/bash
# Static test of .gitea/workflows/release.yml (R-14-12, R-14-14) with grep and awk: trigger and test filter, one job on
# the socket-free deploy label (#2094), no uses:, SSH secrets only in the step "SSH files", the scripts called and their order (the release
# comes after the stage deploy and nothing else may create it), no candidate or approval logic, and `bash -n` of every
# run block. The behaviour of the scripts is tested in their own test files.
# Coverage exception (#1997): no reusable offline Actions expression evaluator exists in the repository.
# Runner selection assertions check source only; evaluated selection with configured or unset variables is not covered.
set -u
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"

WF="$T_ROOT/.gitea/workflows/release.yml"
assert_file "$WF" "release.yml exists"

# step <name-prefix> prints the lines of the step whose name starts with the prefix.
step() {
	awk -v p="      - name: $1" 'index($0, p) == 1 { on = 1; print; next } /^      - name:/ { on = 0 } on { print }' "$WF"
}
# line_of <fixed-text> prints the first line number of the text outside comments (0 if absent).
line_of() { grep -nF -- "$1" "$WF" | grep -vE '^[0-9]+:[[:space:]]*#' | head -n 1 | cut -d: -f1 | grep . || echo 0; }
before() { # $1 earlier text, $2 later text, $3 description
	local a b
	a=$(line_of "$1")
	b=$(line_of "$2")
	if [ "$a" -gt 0 ] && [ "$b" -gt "$a" ]; then pass "$3"; else fail "$3" "'$1' at line $a, '$2' at line $b"; fi
}
has() { # $1 fixed text, $2 description
	if grep -qF -- "$1" "$WF"; then pass "$2"; else fail "$2" "'$1' missing in release.yml"; fi
}
code() { grep -vE '^\s*#' "$WF"; } # the workflow without comment lines

echo "# Trigger and filter (R-14-14)"
assert_eq "name: Release" "$(grep -m1 '^name:' "$WF")" "workflow name"
has "    tags: ['v*']" "push on tags v*"
has "    tags-ignore: ['v*-test.*']" "tags-ignore for test pre-tags"
has "    if: \${{ !contains(github.ref_name, '-test.') && vars.DEPLOY_ENABLED_STAGE == 'true' }}" "job condition against test pre-tags and unconfigured repositories (#1033)"
has "    if: \${{ !contains(github.ref_name, '-test.') && vars.DEPLOY_ENABLED_STAGE != 'true' }}" "disabled repositories get a notice job (#1033)"
assert_eq "0" "$(grep -c '^    branches' "$WF")" "no branch trigger"
assert_eq "0" "$(grep -cE '^  (pull_request|schedule|workflow_dispatch):' "$WF")" "no other trigger"
assert_contains <(step 'Resolve the tag') "'^v[0-9]+\\.[0-9]+\\.[0-9]+\$'" "only vX.Y.Z tags are released"
assert_contains <(step 'Resolve the tag') 'exit 1' "other tags fail the job"
assert_contains <(step 'Resolve the tag') 'RELEASE_SHA=$sha' "commit of the tag resolved"
assert_contains <(step 'Resolve the tag') 'git rev-parse HEAD' "the tag commit is the checked-out commit"

echo "# One deploy job on the socket-free deploy label (#2094)"
assert_eq "release-disabled,release" "$(awk '/^jobs:/ { on = 1; next } on && /^  [A-Za-z0-9_-]+:/ { gsub(/[ :]/, ""); print }' "$WF" | paste -sd, -)" "the release job and its notice twin (#1033)"
job_runs_on() {
	awk -v j="  $1:" '$0 == j { on = 1; next } on && /^  [A-Za-z0-9_-]+:/ { on = 0 }
		on && /^    runs-on:/ { sub(/^    runs-on: /, ""); print }' "$2"
}
DEPLOY_LABEL="\${{ vars.DEPLOY_RUNS_ON || 'deploy' }}"
assert_eq "$DEPLOY_LABEL" "$(job_runs_on release "$WF")" "the release job requests the deploy label, routable by DEPLOY_RUNS_ON"
assert_eq "\${{ vars.CI_RUNS_ON || 'ubuntu-latest' }}" "$(job_runs_on release-disabled "$WF")" "the notice job runs on the general label (#1059)"
CD="$T_ROOT/.gitea/workflows/cd.yml"
assert_eq "$DEPLOY_LABEL" "$(job_runs_on deploy-dev "$CD")" "the dev deploy job requests the deploy label, routable by DEPLOY_RUNS_ON"
assert_eq "\${{ vars.CI_RUNS_ON || 'ubuntu-latest' }}" "$(job_runs_on deploy-dev-disabled "$CD")" "the dev notice job runs on the general label (#1059)"

echo "# Secret and socket never meet in one job (#2094)"
# A structural text check of the workflow files: a guard against regression, not a security boundary (a workflow on any
# pushed branch can still request any label; that is closed by the runners, docs/ci.md). It enforces only the property:
# (a) a job that holds a deployment secret (secrets.DEPLOY_*, secrets[...], toJSON(secrets), secrets: inherit, at workflow
# or job level) requests only the deploy label through its routing expression; (b) no file names a Docker socket path;
# (c) a runs-on that is a list, a flow sequence, a bare matrix lookup, fromJSON or missing is refused only on a job that
# holds such a secret. A job without a deployment secret may request any label, in any workflow file (build-outs add their own).
# Not covered: other secret names read with the dot form, labels produced by a variable's value, container options.
WF_SECRET_ANY='secrets\\[|toJSON\\(secrets|secrets: *inherit'
WF_SOCKET_PATH='docker\\.sock|/var/run/docker'
workflow_violations() { # $1 workflow file; prints one line per violation
	awk -v dl="$DEPLOY_LABEL" -v any="$WF_SECRET_ANY" -v sock="$WF_SOCKET_PATH" '
		BEGIN { matrix_only = "^\\$\\{\\{ *matrix\\.[A-Za-z_.]+ *\\}\\}$" }
		/^[[:space:]]*#/ { next }
		/^jobs:/ { injobs = 1; next }
		injobs && /^  [A-Za-z0-9_-]+:/ { job = $1; sub(/:$/, "", job); order[++n] = job; next }
		{ holds = ($0 ~ any || $0 ~ /secrets\.DEPLOY_/) }
		!injobs && holds { print "workflow level: holds a deployment secret" }
		$0 ~ sock { print (job ? job : "workflow level") ": names a Docker socket path" }
		injobs && job && holds { secret[job] = 1 }
		injobs && job && /^    runs-on:/ { v = $0; sub(/^    runs-on: */, "", v); runs[job] = v; seen[job] = 1 }
		END {
			for (i = 1; i <= n; i++) {
				j = order[i]; v = runs[j]
				if (!secret[j]) continue
				if (!seen[j] || v == "" || v ~ /^[\[{]/ || v ~ matrix_only || v ~ /fromJSON/) print j ": runs-on is not a single scalar"
				else if (v != dl) print j ": holds a deployment secret outside the deploy label"
			}
		}' "$1" || echo "the check itself failed"
}
for wf in "$T_ROOT"/.gitea/workflows/*.yml; do
	assert_eq "" "$(workflow_violations "$wf")" "$(basename "$wf"): no deployment secret outside the deploy label, no socket path"
done
# The check itself, on planted workflows: each must be reported.
plant() { # $1 name, $2 expected text, $3 runs-on value, $4 extra job line, $5 extra workflow-level line
	printf '%s\nenv:\n  X: 1\njobs:\n  j:\n    runs-on: %s\n    %s\n    steps:\n      - run: true\n' "$5" "$3" "$4" >"$T_DIR/plant.yml"
	assert_contains <(workflow_violations "$T_DIR/plant.yml") "$2" "planted: $1"
}
plant "deploy secret on another label" "outside the deploy label" "ubuntu-latest" "env: { K: \${{ secrets.DEPLOY_KEY }} }" ""
plant "secret in bracket form" "outside the deploy label" "ubuntu-latest" "env: { K: \${{ secrets['DEPLOY_KEY'] }} }" ""
plant "toJSON(secrets)" "outside the deploy label" "ubuntu-latest" "env: { K: \${{ toJSON(secrets) }} }" ""
plant "secrets: inherit" "outside the deploy label" "ubuntu-latest" "secrets: inherit" ""
plant "workflow-level secret" "workflow level: holds" "ubuntu-latest" "" "  S: \${{ secrets.DEPLOY_KEY }}"
plant "secret job with a runs-on list" "not a single scalar" "[ubuntu-latest, other]" "env: { K: \${{ secrets.DEPLOY_KEY }} }" ""
plant "secret job with a matrix runs-on" "not a single scalar" "\${{ matrix.runner }}" "env: { K: \${{ secrets.DEPLOY_KEY }} }" ""
plant "secret job with a multi-line runs-on" "not a single scalar" "" "env: { K: \${{ secrets.DEPLOY_KEY }} }" ""
plant "secret job on another literal label" "outside the deploy label" "other-runner" "env: { K: \${{ secrets.DEPLOY_KEY }} }" ""
plant "docker socket volume" "Docker socket path" "ubuntu-latest" "container: { volumes: ['/var/run/docker.sock:/s'] }" ""
plant_ok() { # $1 name, $2 runs-on value: a job without a deployment secret may request any label
	printf 'jobs:\n  j:\n    runs-on: %s\n    steps:\n      - run: true\n' "$2" >"$T_DIR/plant.yml"
	assert_eq "" "$(workflow_violations "$T_DIR/plant.yml")" "planted, accepted: $1"
}
plant_ok "foreign workflow with a literal label and no secret" "ci-heavy"
plant_ok "matrix runs-on and no secret" "\${{ matrix.runner }}"
has "    timeout-minutes: 90" "timeout 90 minutes"
has "      image: docker:29.9.0-cli" "job container docker:29.9.0-cli"
has "  group: deploy-stage" "concurrency group deploy-stage"
has "  cancel-in-progress: false" "runs are queued, not cancelled"
has "apk add --no-cache bash openssh-client git curl jq" "tools through apk"
has "[ \"\$attempt\" -lt 6 ] || exit 1" "apk retries"
has "git config --global credential.helper" "clone through a credential helper"
has "git checkout --quiet --detach \"\${GITHUB_SHA}\"" "checkout of the run commit"
has "fetch --quiet origin '+refs/heads/main:refs/remotes/origin/main' '+refs/tags/*:refs/tags/*'" "the release fetches main and the tags, not a clone (issue 1741)"
assert_eq "0" "$(grep -cE '^\s*-?\s*uses:' "$WF")" "no uses: actions"
has "R-14-19" "image-scan gap documented"

echo "# Environment and secrets"
for v in DEPLOY_BASSLAB_HOST DEPLOY_BASSLAB_PORT DEPLOY_BASSLAB_USER DEPLOY_BASSLAB_PATH_STAGE DEPLOY_BASSLAB_URL_STAGE DEPLOY_BASSLAB_KEEP DEPLOY_ENABLED_STAGE DEPLOY_STACK_STAGE DEPLOY_NGINX_PORT_STAGE DEPLOY_CADDY_PORT_STAGE; do
	has "      $v: \${{ vars.$v }}" "$v from vars"
done
has "      GITEA_URL: \${{ github.server_url }}" "GITEA_URL from the server URL"
has "      GITEA_TOKEN: \${{ github.token }}" "GITEA_TOKEN is the run token"
has "GITEA_OWNER=\${GITHUB_REPOSITORY%%/*}" "GITEA_OWNER from github.repository"
has "GITEA_REPO=\${GITHUB_REPOSITORY#*/}" "GITEA_REPO from github.repository"
assert_eq "2" "$(grep -c 'secrets\.DEPLOY_' "$WF")" "two deploy secrets are used"
assert_eq "2" "$(step 'SSH files' | grep -c 'secrets\.DEPLOY_')" "deploy secrets only in the step \"SSH files\""
assert_eq "2" "$(grep -c 'secrets\.' "$WF")" "no other secret is used"
assert_eq "1" "$(step 'SSH files' | grep -c 'set +x')" "step \"SSH files\" runs with set +x"
assert_eq "0" "$(grep -cE 'set -[a-z]*x' "$WF")" "no set -x anywhere"
assert_eq "2" "$(step 'SSH files' | grep -cE 'chmod 600|umask 077')" "SSH files: umask 077 and chmod 600"
assert_contains <(step 'Remove SSH files') "if: always()" "cleanup step always runs"
assert_contains <(step 'Remove SSH files') 'rm -rf "${RUNNER_TEMP:-/tmp}/basic-release"' "cleanup removes the temp directory"
assert_contains <(step 'Remove SSH files') "--unset credential.helper" "cleanup removes the credential helper"
assert_contains <(step 'Checkout') 'echo "password=${GITEA_TOKEN}"' "checkout: the credential helper reads the job-level run token (#1080)"
assert_eq "0" "$(step 'Checkout' | grep -c 'GITHUB_TOKEN')" "checkout: no step-only token that later steps would miss (#1080)"

echo "# Steps and their order: deploy to stage, then the release"
assert_eq "Notice,Tools,Checkout (run token through a credential helper, main and tags),Resolve the tag,SSH files,Deploy to stage,Gitea release,Remove SSH files and credential helper" \
	"$(grep -E '^      - name:' "$WF" | sed 's/^      - name: //' | paste -sd, -)" "the steps in order"
before '- name: Resolve the tag' '- name: SSH files' "tag check before any SSH file exists"
before '- name: SSH files' 'bin/deploy.sh stage' "SSH files before the deploy"
before 'bin/deploy.sh stage' 'bin/release-publish.sh' "the stage deploy comes before the release"
before 'bin/release-publish.sh' '- name: Remove SSH files' "the release comes before the cleanup"
has 'bin/deploy.sh stage "$RELEASE_SHA"' "stage deploy for the tag commit"
has 'bin/release-publish.sh "$GITHUB_REF_NAME" "$RELEASE_SHA"' "release for the tag and SHA"
assert_eq "1" "$(code | grep -c 'bin/deploy.sh')" "deploy.sh is called once"
assert_eq "1" "$(code | grep -c 'bin/release-publish.sh')" "release-publish.sh is called once"
assert_eq "bin/deploy.sh,bin/release-publish.sh" "$(code | grep -o 'bin/[a-z-]*\.sh' | sort -u | paste -sd, -)" "no other script of bin/ is called"
assert_eq "0" "$(step 'Deploy to stage' | grep -c 'release-publish')" "the deploy step creates no release"
assert_eq "0" "$(step 'Resolve the tag' | grep -c 'release-publish')" "no release before the deploy: tag step"
assert_eq "0" "$(step 'Gitea release' | grep -c 'deploy.sh')" "the release step deploys nothing"
assert_eq "0" "$(step 'Gitea release' | grep -c 'continue-on-error')" "a failed release is not ignored"
assert_eq "0" "$(grep -c 'continue-on-error' "$WF")" "no step is allowed to fail"
assert_eq "3" "$(code | grep -cE '^\s*if:')" "only the two job conditions and the cleanup are conditional"
assert_eq "0" "$(awk '/^  release-disabled:/ {on=1; next} /^  release:/ {on=0} on' "$WF" | grep -cE 'secrets\.|bin/|ssh|git clone')" "the notice job touches no secret, script, SSH or clone"
assert_contains <(step 'Deploy to stage') 'export DEPLOY_SSH_KEY_FILE="$dir/key" DEPLOY_SSH_KNOWN_HOSTS_FILE="$dir/known_hosts"' "deploy uses the SSH files of the step"

echo "# No candidate, approval or journal logic (R-14-12)"
for word in RELEASE_APPROVERS RELEASE_DIGEST RELEASE_API_TOKEN RELEASE_RC_TAG RELEASE_FINAL_TAG RELEASE_DIGESTS_FILE release-check release-ci-gate release-report release-retag release-candidate '-rc' 'approv' 'digest' 'comment' 'journal' 'retag' 'seed' '--demo'; do
	assert_eq "0" "$(code | grep -ciE -- "$word")" "no '$word' in release.yml"
done

echo "# The step \"Resolve the tag\" refuses what must not be released"
# The run block of the step is executed against temporary repositories: an origin with main and an unmerged feature
# branch, and a clone like the one of the job (full clone, the checked-out commit is GITHUB_SHA).
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
step 'Resolve the tag' | awk '
	/^ *run: \|$/ { match($0, /^ */); base = RLENGTH; on = 1; next }
	on { match($0, /^ */); if ($0 !~ /[^ ]/ || RLENGTH > base) { sub(/^ */, ""); print; next } on = 0 }' >"$T_DIR/resolve.sh"
assert_eq "1" "$(grep -c 'merge-base --is-ancestor' "$T_DIR/resolve.sh")" "the step checks that the tagged commit is on main"
O="$T_DIR/provenance-origin.git"
W="$T_DIR/provenance-work"
git init -q --bare "$O"
git -C "$O" symbolic-ref HEAD refs/heads/main
git clone -q "$O" "$T_DIR/provenance-pusher" 2>/dev/null
P="$T_DIR/provenance-pusher"
git -C "$P" symbolic-ref HEAD refs/heads/main
for kv in user.name=Test user.email=test@example.invalid commit.gpgsign=false tag.gpgsign=false; do git -C "$P" config "${kv%%=*}" "${kv#*=}"; done
git -C "$P" commit -q --allow-empty -m "chore: start"
git -C "$P" commit -q --allow-empty -m "feat: merged work"
git -C "$P" push -q origin main 2>/dev/null
MERGED=$(git -C "$P" rev-parse HEAD)
git -C "$P" checkout -q -b feature/unmerged
git -C "$P" commit -q --allow-empty -m "feat: work that never reached main"
git -C "$P" push -q origin feature/unmerged 2>/dev/null
UNMERGED=$(git -C "$P" rev-parse HEAD)
git -C "$P" tag -a v0.1.0 -m "Release v0.1.0" "$MERGED"
git -C "$P" tag -a v0.2.0 -m "Release v0.2.0" "$UNMERGED"
git -C "$P" tag v0.3.0 "$UNMERGED"
git -C "$P" tag -a v0.4.0 -m "Release v0.4.0" "$MERGED"
git -C "$P" tag v0.1.0-rc.1 "$MERGED"
git -C "$P" tag vfoo "$MERGED"
git -C "$P" push -q origin --tags 2>/dev/null
git clone -q "$O" "$W" 2>/dev/null
resolve() { # <checked-out commit>: runs the step as the job would, in the clone (GITHUB_REF_NAME from the caller)
	git -C "$W" checkout -q --detach "$1"
	: >"$T_DIR/github-env"
	ln -sfn "$T_ROOT/bin" "$W/bin"
	run env BASIC_ROOT="$W" bash -c 'cd "$1" && exec bash "$2"' _ "$W" "$T_DIR/resolve.sh"
}
export GITHUB_REPOSITORY=owner/repo GITHUB_ENV="$T_DIR/github-env"
export GITEA_URL=https://gitea.test GITEA_OWNER=owner GITEA_REPO=repo GITEA_TOKEN=test-token-123
stub_api_init
stub_route GET '/releases/tags/v0\.4\.0$' 200 '{"tag_name":"v0.4.0","draft":false,"prerelease":false}'
GITHUB_REF_NAME=v0.1.0 resolve "$MERGED"
assert_rc 0 "an annotated tag on a commit of main passes"
assert_contains "$T_DIR/github-env" "RELEASE_SHA=$MERGED" "the release SHA is exported"
assert_contains "$T_DIR/github-env" "GITEA_OWNER=owner" "the owner is exported"
assert_contains "$T_DIR/github-env" "GITEA_REPO=repo" "the repository is exported"
stub_api_init
stub_route GET '/releases/tags/v0\.4\.0$' 404 '{"message":"release does not exist"}'
GITHUB_REF_NAME=v0.1.0 resolve "$MERGED"
assert_rc 1 "another reachable tag without a published release stops the run (#610)"
assert_contains "$T_ERR" "bin/release-publish.sh v0.4.0 $MERGED" "the backfill command is printed"
assert_eq "" "$(cat "$T_DIR/github-env")" "nothing is exported for the unpublished tag"
stub_api_init
stub_route GET '/releases/tags/v0\.4\.0$' 200 '{"tag_name":"v0.4.0","draft":false,"prerelease":false}'
GITHUB_REF_NAME=v0.2.0 resolve "$UNMERGED"
assert_rc 1 "an annotated tag on an unmerged commit is refused"
assert_contains "$T_ERR" "is not on main" "the unmerged commit is explained"
assert_eq "" "$(cat "$T_DIR/github-env")" "nothing is exported for the unmerged commit"
GITHUB_REF_NAME=v0.3.0 resolve "$UNMERGED"
assert_rc 1 "a lightweight tag on an unmerged commit is refused"
GITHUB_REF_NAME=v0.4.0 resolve "$(git -C "$W" rev-parse "$MERGED~1")"
assert_rc 1 "a tag that does not point to the checked-out commit is refused"
assert_contains "$T_ERR" "not to the checked-out commit" "the moved tag is explained"
for bad in v0.1.0-rc.1 vfoo; do
	GITHUB_REF_NAME=$bad resolve "$MERGED"
	assert_rc 1 "tag '$bad' is not vX.Y.Z and is refused"
	assert_contains "$T_ERR" "is not vX.Y.Z" "the tag '$bad' is explained"
done

echo "# Syntax of the run blocks"
# Every `run: |` block, written to a file, must pass `bash -n`; ${{ }} expressions belong to env: only.
awk -v dir="$T_DIR" '
	/^ *run: \|$/ { match($0, /^ */); base = RLENGTH; n++; file = sprintf("%s/block-%02d.sh", dir, n); on = 1; next }
	on { match($0, /^ */); if ($0 !~ /[^ ]/ || RLENGTH > base) { sub(/^ */, ""); print > file; next } on = 0 }' "$WF"
blocks=$(count_files "$T_DIR" 'block-*.sh')
if [ "$blocks" -ge 6 ]; then pass "run blocks extracted ($blocks)"; else fail "run blocks extracted" "only $blocks found"; fi
for f in "$T_DIR"/block-*.sh; do
	[ -e "$f" ] || continue
	if bash -n "$f" 2>"$T_DIR/syntax"; then pass "bash -n $(basename "$f")"; else fail "bash -n $(basename "$f")" "$(head -c 300 "$T_DIR/syntax")"; fi
done
assert_eq "0" "$(grep -l '\${{' "$T_DIR"/block-*.sh 2>/dev/null | wc -l | tr -d ' ')" "no expressions inside run blocks"

finish
