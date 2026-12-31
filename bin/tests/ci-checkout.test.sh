#!/bin/bash
# Test of the one-commit CI checkout and of .gitea/scripts/fetch-base.sh (#1741). The checkout step is cut out of ci.yml and run
# against a local bare repository (a stand-in for Gitea) in which a pull request is 60 commits ahead of a base that moved by 60
# commits, so the history the jobs need is exactly what the deepening loop has to find.
. "$(dirname "$0")/lib.sh"
# Hermetic: a job of a pull request labelled ci:full exports CI_SCOPE_FULL=true (and the event, base and output of the run), which
# would make the scope scripts answer "runs everything" before they log the reason this test looks for. Every variable the
# scripts under test read is cleared here; each call below sets what it needs.
unset CI_SCOPE_FULL CI_SCOPE_EVENT CI_SCOPE_BASE GITHUB_EVENT_NAME GITHUB_BASE_REF GITHUB_OUTPUT FETCH_BASE_DEPTH FETCH_BASE_ROUNDS
unset CI_HEAD_SHA CI_PR_NUMBER GITHUB_TOKEN GITHUB_REPOSITORY GITHUB_API_URL GITHUB_SERVER_URL
# These are local-history cases; an inherited API configuration must never replace the diff.
export CI_SCOPE_API=false
CI="$T_ROOT/.gitea/workflows/ci.yml"
FETCH="$T_ROOT/.gitea/scripts/fetch-base.sh"

echo "# no workflow clones the repository"
assert_eq "0" "$(grep -hE '^[^#]*git[^#]* clone' "$T_ROOT"/.gitea/workflows/*.yml | wc -l | tr -d ' ')" "no git clone in any workflow"
assert_eq "0" "$(grep -c -- '--depth 1' "$T_ROOT/.gitea/workflows/cd.yml" | grep -vc '^[1-9]')" "cd.yml checks out one commit"
assert_eq "1" "$(grep -c 'fetch --quiet --no-tags --depth 1 origin "${GITHUB_SHA}"' "$CI")" "ci.yml: the shared checkout fetches one commit"
assert_eq "0" "$(grep -cE 'git (fetch|clone)[^#]*(\+refs/heads/\$PR_BASE|--unshallow)' "$CI")" "ci.yml: no inline base fetch outside fetch-base.sh"
assert_contains "$CI" 'sh .gitea/scripts/fetch-base.sh "$PR_BASE"' "secrets scan: the PR range comes from fetch-base.sh"
assert_contains "$CI" 'sh .gitea/scripts/fetch-base.sh --history "$history" "$PR_BASE"' "secrets scan: a pull request reads all branches and tags without file contents for the private-file check"
assert_contains "$CI" 'sh .gitea/scripts/fetch-base.sh --full' "secrets scan: schedule and manual runs fetch the whole history"
assert_contains "$CI" '[ ! -f .starter.lock ] || sh .gitea/scripts/fetch-base.sh --full' "build-outs fetch the history the starter guard reads"
for f in ci-scope backend-tests-scope; do
	assert_contains "$T_ROOT/.gitea/scripts/$f.sh" 'fetch-base.sh" "$base"' "$f.sh fetches the base through fetch-base.sh"
done
assert_contains "$T_ROOT/bin/check/changelog-fragment.sh" 'fetch-base.sh" "$base"' "changelog-fragment.sh fetches the base through fetch-base.sh"

echo "# every step that fetches reads the run token (the credential helper reads GITHUB_TOKEN when git calls it)"
# A step is a block that starts with six spaces and a dash; it needs GITHUB_TOKEN in its env when its run line reaches origin.
untokened=$(awk '
	function check() { if (step ~ /(fetch-base\.sh|ci-scope\.sh|backend-tests-scope\.sh|changelog-fragment\.sh|git fetch)/ && step !~ /GITHUB_TOKEN: \$\{\{ github\.token \}\}/ && step !~ /clone --quiet|fetch --quiet --no-tags --depth 1 origin "\$\{GITHUB_SHA\}"/) print name }
	/^      - / { check(); step = ""; name = $0 }
	$0 !~ /^ *#/ { step = step "\n" $0 }
	END { check() }' "$CI")
assert_eq "" "$untokened" "no step that calls fetch-base.sh, a scope script, the changelog check or git fetch lacks GITHUB_TOKEN"
assert_contains "$CI" 'Old starter tag' "the old starter tag is fetched by a workflow step with the token"
assert_contains "$CI" "[ -f .starter.lock ] || git fetch --quiet --no-tags --depth 1 origin +refs/tags/v2.1.2" "the old starter tag is fetched in the starter only (a depth-1 fetch would make a build-out shallow again)"
assert_eq "1" "$(grep -cE 'git fetch[^#]*--depth' "$CI")" "ci.yml: the only inline fetch with --depth after the checkout is the guarded tag fetch"
# the tests that read the tag: a build-out skips, the starter fails, both under CI=true
TT="$T_ROOT/bin/tests/starter-update-project-exports.test.sh"
assert_contains "$TT" '[ "${CI:-}" = true ] && [ ! -f "$T_ROOT/.starter.lock" ]' "the missing-tag failure applies to the starter only"

echo "# the real checkout step against a local server"
export GIT_CONFIG_GLOBAL="$T_DIR/gitconfig" GIT_CONFIG_NOSYSTEM=1 GIT_TERMINAL_PROMPT=0
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid
: >"$GIT_CONFIG_GLOBAL"
SRV="$T_DIR/srv"
mkdir -p "$SRV"
ORIGIN="$SRV/o/r.git"
git init -q --bare -b develop "$ORIGIN"
# what the real server relies on for a fetch by commit id; protocol v0 below makes this setting the deciding one
git -C "$ORIGIN" config uploadpack.allowReachableSHA1InWant true
W="$T_DIR/w"
git init -q -b develop "$W"
c() { git -C "$W" commit -q --allow-empty -m "$1"; }
c base
BASE=$(git -C "$W" rev-parse HEAD)
git -C "$W" checkout -q -b feature
for i in $(seq 1 60); do c "feature $i"; done
HEAD_SHA=$(git -C "$W" rev-parse HEAD)
git -C "$W" checkout -q develop
for i in $(seq 1 60); do c "develop $i"; done
git -C "$W" push -q "$ORIGIN" develop:refs/heads/develop
# the pull request head lives under refs/pull, as on Gitea, not under a branch
git -C "$W" push -q "$ORIGIN" "$HEAD_SHA:refs/pull/1/head"
git -C "$W" tag v1.0.0 "$BASE"; git -C "$W" push -q "$ORIGIN" v1.0.0

# a pull request that merged a 200-commit side branch (forked at the base) while the base moved by 60: half of the range sits
# behind the first deepening round, so only the shallow-boundary check keeps the range whole
git -C "$W" checkout -q -b side "$BASE"
for i in $(seq 1 200); do c "side $i"; done
git -C "$W" checkout -q -b merged "$BASE"
for i in $(seq 1 3); do c "merged $i"; done
git -C "$W" merge -q --no-ff -m "merge side" side
MERGED=$(git -C "$W" rev-parse HEAD)
git -C "$W" push -q "$ORIGIN" "$MERGED:refs/pull/3/head"

# the run block of the step anchored as checkout, with the 10 spaces of YAML indentation removed
awk '/^      - &checkout/ { on = 1; next } on && /^        run: \|/ { run = 1; next } run && /^      - / { exit } run { sub(/^          /, ""); print }' "$CI" >"$T_DIR/checkout.sh"
[ -s "$T_DIR/checkout.sh" ] && pass "the checkout step is found in ci.yml" || fail "the checkout step is found in ci.yml"
J="$T_DIR/job"
mkdir -p "$J"
checkout() { (cd "$J" && GITHUB_TOKEN=x GITHUB_SERVER_URL="file://$SRV" GITHUB_REPOSITORY=o/r GITHUB_SHA="$1" bash "$T_DIR/checkout.sh" 2>&1); }
out=$(GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=protocol.version GIT_CONFIG_VALUE_0=0 checkout "$HEAD_SHA")
assert_eq "$HEAD_SHA" "$(git -C "$J" rev-parse HEAD)" "the run commit is checked out (protocol v0, commit under refs/pull)"
assert_eq "1" "$(git -C "$J" rev-list --count HEAD)" "the checkout holds one commit"
assert_eq "true" "$(git -C "$J" rev-parse --is-shallow-repository)" "the checkout is shallow"
assert_eq "" "$(git -C "$J" for-each-ref)" "no branch or tag was fetched"
assert_contains_text "$out" "checkout: ${HEAD_SHA:0:7} feature 60" "the final log line is printed"
out=$(checkout "$HEAD_SHA")
assert_eq "1" "$(git -C "$J" rev-list --count HEAD)" "protocol v2 gives the same one commit"
assert_eq "" "$(git -C "$J" status --porcelain)" "the work tree is clean"
assert_eq "" "$(git -C "$J" config --local --get-regexp credential)" "no credential is stored in the repository configuration"

echo "# fetch-base.sh deepens until the merge base exists"
out=$(cd "$J" && GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=protocol.version GIT_CONFIG_VALUE_0=0 sh "$FETCH" develop 2>&1); rc=$?
assert_eq "0" "$rc" "60 ahead of a base that moved by 60: exit 0 ($out)"
assert_contains_text "$out" "deepening round" "the loop deepened"
assert_eq "$BASE" "$(git -C "$J" merge-base origin/develop HEAD)" "the merge base is the base commit"
assert_eq "60" "$(git -C "$J" rev-list --count origin/develop..HEAD)" "the range origin/develop..HEAD holds the 60 pull request commits, as with a full clone"
git -C "$J" diff --name-only origin/develop...HEAD >/dev/null 2>&1; assert_eq "0" "$?" "the three-dot diff of the scope scripts is computable"
[ -f "$J/.git/shallow" ] || : >"$J/.git/shallow"
assert_eq "" "$(git -C "$J" rev-list origin/develop..HEAD | grep -Fxf "$J/.git/shallow")" "no commit of the range is a shallow boundary"
assert_eq "" "$(git -C "$J" for-each-ref --format='%(refname)' | grep -v '^refs/remotes/origin/develop$')" "only the base branch was fetched as a ref"
git -C "$W" rev-list "develop..$HEAD_SHA" >"$T_DIR/full-range"
assert_eq "$(sort "$T_DIR/full-range")" "$(git -C "$J" rev-list origin/develop..HEAD | sort)" "the range equals the range of the full history"

echo "# a merge of a long side branch: the range must not lose the commits behind the first round"
checkout "$MERGED" >/dev/null
out=$(cd "$J" && sh "$FETCH" develop 2>&1); rc=$?
assert_eq "0" "$rc" "merge topology: exit 0 ($out)"
git -C "$W" rev-list "develop..$MERGED" | sort >"$T_DIR/full-range"
assert_eq "204" "$(wc -l <"$T_DIR/full-range" | tr -d ' ')" "the full-history range has 3 + merge + 200 commits"
assert_eq "$(cat "$T_DIR/full-range")" "$(git -C "$J" rev-list origin/develop..HEAD | sort)" "the range equals the range of the full history (no commit falls out of the secrets scan)"

echo "# a merge of an old branch must not make an old commit the merge base (review of 2026-11-25)"
ORIGIN2="$SRV/p/q.git"
git init -q --bare -b develop "$ORIGIN2"
git -C "$ORIGIN2" config uploadpack.allowReachableSHA1InWant true
W2="$T_DIR/w2"
git init -q -b develop "$W2"
c2() { git -C "$W2" commit -q --allow-empty -m "$1"; }
mkdir -p "$W2/backend" "$W2/docs"; printf 'v0\n' >"$W2/backend/app.txt"; printf 'd0\n' >"$W2/docs/guide.md"
git -C "$W2" add -A; c2 B
B2=$(git -C "$W2" rev-parse HEAD)
git -C "$W2" checkout -q -b side
c2 "old branch from B"
git -C "$W2" checkout -q develop
printf 'v1\n' >"$W2/backend/app.txt"; git -C "$W2" commit -q -am M
M2=$(git -C "$W2" rev-parse HEAD)
for i in $(seq 1 100); do c2 "develop $i"; done
git -C "$W2" merge -q --no-ff -m "merge the old branch" side
git -C "$W2" push -q "$ORIGIN2" develop:refs/heads/develop
git -C "$W2" checkout -q -b pr "$M2"
printf 'v0\n' >"$W2/backend/app.txt"; printf 'd1\n' >"$W2/docs/guide.md"; git -C "$W2" commit -q -am "revert the backend change, edit docs"
PR2=$(git -C "$W2" rev-parse HEAD)
git -C "$W2" push -q "$ORIGIN2" "$PR2:refs/pull/1/head"
J2="$T_DIR/job2"; mkdir -p "$J2"
(cd "$J2" && GITHUB_TOKEN=x GITHUB_SERVER_URL="file://$SRV" GITHUB_REPOSITORY=p/q GITHUB_SHA="$PR2" bash "$T_DIR/checkout.sh" >/dev/null 2>&1)
out=$(cd "$J2" && sh "$FETCH" develop 2>&1); rc=$?
assert_eq "0" "$rc" "old-branch topology: exit 0 ($out)"
assert_eq "$M2" "$(git -C "$J2" merge-base origin/develop HEAD)" "the merge base is M, not the older B (same as the full history)"
assert_eq "$(git -C "$W2" diff --name-only "develop...$PR2")" "$(git -C "$J2" diff --name-only origin/develop...HEAD)" "the changed files equal those of the full history (the backend change is not lost)"

echo "# the private-file check reads all history on a pull request (no check is narrowed)"
mkdir -p "$T_DIR/stubs"; printf '#!/bin/sh\nexit 0\n' >"$T_DIR/stubs/gitleaks"; chmod +x "$T_DIR/stubs/gitleaks"
ORIGIN3="$SRV/s/t.git"
git init -q --bare -b develop "$ORIGIN3"
git -C "$ORIGIN3" config uploadpack.allowReachableSHA1InWant true
W3="$T_DIR/w3"
git init -q -b develop "$W3"
printf '{"private":"dummy-only"}\n' >"$W3/.accounts.json"
git -C "$W3" add -f .accounts.json; git -C "$W3" commit -q -m "add a private file"
git -C "$W3" rm -q --cached .accounts.json; rm "$W3/.accounts.json"; git -C "$W3" commit -q -m "remove it again"
for i in $(seq 1 120); do git -C "$W3" commit -q --allow-empty -m "develop $i"; done
git -C "$W3" push -q "$ORIGIN3" develop:refs/heads/develop
git -C "$W3" checkout -q -b pr3; git -C "$W3" commit -q --allow-empty -m "pr"
PR3=$(git -C "$W3" rev-parse HEAD); git -C "$W3" push -q "$ORIGIN3" "$PR3:refs/pull/1/head"
J3="$T_DIR/job3"; mkdir -p "$J3"
(cd "$J3" && GITHUB_TOKEN=x GITHUB_SERVER_URL="file://$SRV" GITHUB_REPOSITORY=s/t GITHUB_SHA="$PR3" bash "$T_DIR/checkout.sh" >/dev/null 2>&1)
(cd "$J3" && sh "$FETCH" develop >/dev/null 2>&1)
scan() { env BASIC_ROOT="$J3" PATH="$T_DIR/stubs:$PATH" "$@" bash "$T_ROOT/bin/check/secret-scan.sh" >"$T_DIR/scan.out" 2>"$T_DIR/scan.err"; }
scan; rc=$?
assert_eq "0" "$rc" "precondition: the shallow history of the pull request alone does not hold the removed private file"
# the server does not know filters: fail loudly, never settle for another result
(cd "$J3" && sh "$FETCH" --history "$T_DIR/hist-refused.git" >"$T_DIR/h.out" 2>&1); rc=$?
assert_eq "1" "$rc" "a server that refuses the filter: exit 1"
assert_contains "$T_DIR/h.out" "filtering not recognized" "a server that refuses the filter: the reason is printed"
git -C "$ORIGIN3" config uploadpack.allowFilter true
(cd "$J3" && sh "$FETCH" --history "$T_DIR/hist.git" >"$T_DIR/h.out" 2>&1); rc=$?
assert_eq "0" "$rc" "a server that allows filters: exit 0 ($(cat "$T_DIR/h.out"))"
assert_eq "0" "$(git -C "$T_DIR/hist.git" cat-file --batch-all-objects --batch-check | grep -c ' blob ')" "the history store holds commits and trees, no file contents"
scan SECRET_SCAN_HISTORY_DIR="$T_DIR/hist.git"; rc=$?
assert_eq "1" "$rc" "the removed private file outside the fetched history is still found"
assert_contains "$T_DIR/scan.err" "Private QA account files must not appear" "the failure names the rule"
assert_eq "true" "$(git -C "$J3" rev-parse --is-shallow-repository)" "the shallow checkout is untouched by the history fetch"
scan SECRET_SCAN_HISTORY_DIR="$T_DIR/nothing.git"; rc=$?
assert_eq "1" "$rc" "a missing history directory fails the check instead of narrowing it"

echo "# a failed deepening makes both scope selectors run everything (no diff against an unproven merge base)"
fresh2() { rm -rf "$J2"; mkdir -p "$J2"; (cd "$J2" && GITHUB_TOKEN=x GITHUB_SERVER_URL="file://$SRV" GITHUB_REPOSITORY=p/q GITHUB_SHA="$PR2" bash "$T_DIR/checkout.sh" >/dev/null 2>&1); }
fresh2
(cd "$J2" && FETCH_BASE_ROUNDS=0 sh "$FETCH" develop >/dev/null 2>&1)
assert_eq "B" "$(git -C "$J2" log -1 --format=%s "$(git -C "$J2" merge-base origin/develop HEAD)")" "precondition: after the first fetch an older, wrong merge base is computable"
git -C "$J2" diff --name-only origin/develop...HEAD | grep -q '^backend/' && fail "precondition: the wrong diff hides the backend change" || pass "precondition: the wrong diff hides the backend change"
fresh2
: >"$T_DIR/out2"
(cd "$J2" && GITHUB_OUTPUT="$T_DIR/out2" CI_SCOPE_EVENT=pull_request CI_SCOPE_BASE=develop FETCH_BASE_ROUNDS=0 bash "$T_ROOT/.gitea/scripts/ci-scope.sh" backend) >"$T_DIR/s.out" 2>&1
assert_contains "$T_DIR/out2" "run=true" "ci-scope: a failed deepening runs the backend jobs"
assert_contains "$T_DIR/s.out" "merge base not proven complete" "ci-scope: the reason is logged"
fresh2
: >"$T_DIR/out2"
(cd "$J2" && GITHUB_OUTPUT="$T_DIR/out2" CI_SCOPE_EVENT=pull_request CI_SCOPE_BASE=develop FETCH_BASE_ROUNDS=0 bash "$T_ROOT/.gitea/scripts/backend-tests-scope.sh") >"$T_DIR/s.out" 2>&1
assert_contains "$T_DIR/out2" "tier=full" "backend-tests-scope: a failed deepening selects the full tier"
assert_contains "$T_DIR/s.out" "merge base not proven complete" "backend-tests-scope: the reason is logged"
fresh2
(cd "$J2" && BASIC_ROOT="$J2" CI_SCOPE_BASE=develop FETCH_BASE_ROUNDS=0 bash "$T_ROOT/bin/check/changelog-fragment.sh") >"$T_DIR/s.out" 2>&1
assert_contains "$T_DIR/s.out" "merge base not proven complete" "changelog check: skipped with the reason, no diff against the wrong base"

echo "# two merge bases in the shallow history where the full history has one: everything runs"
ORIGIN4="$SRV/u/v.git"
git init -q --bare -b develop "$ORIGIN4"
git -C "$ORIGIN4" config uploadpack.allowReachableSHA1InWant true
W4="$T_DIR/w4"
git init -q -b develop "$W4"
mkdir -p "$W4/backend" "$W4/docs"; printf 'v0\n' >"$W4/backend/app.txt"; printf 'd0\n' >"$W4/docs/guide.md"
git -C "$W4" add -A; git -C "$W4" commit -q -m R
c4() { git -C "$W4" commit -q --allow-empty -m "$1"; }
git -C "$W4" checkout -q -b old
GIT_COMMITTER_DATE="2099-01-01T00:00:00Z" git -C "$W4" commit -q --allow-empty -m T1
T1=$(git -C "$W4" rev-parse HEAD)
c4 T2
T2=$(git -C "$W4" rev-parse HEAD)
git -C "$W4" checkout -q develop
c4 X
git -C "$W4" merge -q --no-ff -m X2 "$T1"
printf 'v1\n' >"$W4/backend/app.txt"; git -C "$W4" commit -q -am M
M4=$(git -C "$W4" rev-parse HEAD)
for i in $(seq 1 48); do c4 "e$i"; done
git -C "$W4" merge -q --no-ff -m "develop tip" "$T2"
git -C "$W4" push -q "$ORIGIN4" develop:refs/heads/develop
git -C "$W4" checkout -q -b pr4 "$M4"
printf 'v0\n' >"$W4/backend/app.txt"; printf 'd1\n' >"$W4/docs/guide.md"; git -C "$W4" commit -q -am q1
for i in $(seq 1 47); do c4 "q$i"; done
PR4=$(git -C "$W4" commit-tree -p "$(git -C "$W4" rev-parse HEAD)" -p "$T1" -m "merge T1 again" "$(git -C "$W4" rev-parse 'HEAD^{tree}')")
git -C "$W4" push -q "$ORIGIN4" "$PR4:refs/pull/1/head"
assert_eq "1" "$(git -C "$W4" merge-base --all develop "$PR4" | wc -l | tr -d ' ')" "the full history has one merge base"
J4="$T_DIR/job4"
fresh4() { rm -rf "$J4"; mkdir -p "$J4"; (cd "$J4" && GITHUB_TOKEN=x GITHUB_SERVER_URL="file://$SRV" GITHUB_REPOSITORY=u/v GITHUB_SHA="$PR4" bash "$T_DIR/checkout.sh" >/dev/null 2>&1); }
fresh4
(cd "$J4" && sh "$FETCH" develop >/dev/null 2>&1)
assert_eq "2" "$(git -C "$J4" merge-base --all origin/develop HEAD | wc -l | tr -d ' ')" "precondition: the shallow history shows two merge bases"
fresh4; : >"$T_DIR/out4"
(cd "$J4" && GITHUB_OUTPUT="$T_DIR/out4" CI_SCOPE_EVENT=pull_request CI_SCOPE_BASE=develop bash "$T_ROOT/.gitea/scripts/ci-scope.sh" backend) >"$T_DIR/s.out" 2>&1
assert_contains "$T_DIR/out4" "run=true" "ci-scope: two merge bases run the backend jobs"
assert_contains "$T_DIR/s.out" "more than one merge base" "ci-scope: the reason is logged"
fresh4; : >"$T_DIR/out4"
(cd "$J4" && GITHUB_OUTPUT="$T_DIR/out4" CI_SCOPE_EVENT=pull_request CI_SCOPE_BASE=develop bash "$T_ROOT/.gitea/scripts/backend-tests-scope.sh") >"$T_DIR/s.out" 2>&1
assert_contains "$T_DIR/out4" "tier=full" "backend-tests-scope: two merge bases select the full tier"

echo "# a private file added and removed in commits reachable only from the run commit is found"
ORIGIN6="$SRV/x/y.git"
git init -q --bare -b develop "$ORIGIN6"
git -C "$ORIGIN6" config uploadpack.allowReachableSHA1InWant true
git -C "$ORIGIN6" config uploadpack.allowFilter true
W6="$T_DIR/w6"
git init -q -b develop "$W6"
git -C "$W6" commit -q --allow-empty -m "clean base"
git -C "$W6" push -q "$ORIGIN6" develop:refs/heads/develop
git -C "$W6" checkout -q -b pr5
printf '{"private":"dummy-only"}\n' >"$W6/.accounts.json"; git -C "$W6" add -f .accounts.json; git -C "$W6" commit -q -m "pr adds a private file"
git -C "$W6" rm -q --cached .accounts.json; rm "$W6/.accounts.json"; git -C "$W6" commit -q -m "pr removes it again"
PR5=$(git -C "$W6" rev-parse HEAD); git -C "$W6" push -q "$ORIGIN6" "$PR5:refs/pull/5/head"
J5="$T_DIR/job5"; mkdir -p "$J5"
(cd "$J5" && GITHUB_TOKEN=x GITHUB_SERVER_URL="file://$SRV" GITHUB_REPOSITORY=x/y GITHUB_SHA="$PR5" bash "$T_DIR/checkout.sh" >/dev/null 2>&1)
(cd "$J5" && sh "$FETCH" develop >/dev/null 2>&1 && sh "$FETCH" --history "$T_DIR/hist5.git" develop >"$T_DIR/h5.out" 2>&1); rc=$?
assert_eq "0" "$rc" "the history store of the pull request is built ($(cat "$T_DIR/h5.out" 2>/dev/null))"
assert_eq "" "$(git -C "$T_DIR/hist5.git" for-each-ref --format='%(refname)' --contains "$PR5" | grep -v '^refs/run/head$')" "no branch or tag in the store reaches the run commit"
J3_SAVE=$J3; J3=$J5
scan SECRET_SCAN_HISTORY_DIR="$T_DIR/hist5.git"; rc=$?
J3=$J3_SAVE
assert_eq "1" "$rc" "the private file of the run commit's own history fails the check"
assert_contains "$T_DIR/scan.err" "Private QA account files must not appear" "the failure names the rule"

echo "# an empty history store does not pass the private-file check"
EMPTY="$T_DIR/empty.git"; git init -q --bare "$EMPTY"
scan SECRET_SCAN_HISTORY_DIR="$EMPTY"; rc=$?
assert_eq "1" "$rc" "an empty store fails (it does not hold the commit under test)"
assert_contains "$T_DIR/scan.err" "vacuous" "the failure says why"

echo "# no remote and an authentication error fail at once"
NOREMOTE="$T_DIR/noremote"; git init -q "$NOREMOTE"; git -C "$NOREMOTE" commit -q --allow-empty -m x
start=$SECONDS
out=$(cd "$NOREMOTE" && sh "$FETCH" develop 2>&1); rc=$?
assert_eq "1" "$rc" "no origin: exit 1"
[ $((SECONDS - start)) -lt 4 ] && pass "no origin: no retry delay" || fail "no origin: no retry delay"

echo "# the loop is bounded and fails loudly"
checkout "$HEAD_SHA" >/dev/null
out=$(cd "$J" && FETCH_BASE_DEPTH=5 FETCH_BASE_ROUNDS=2 sh "$FETCH" develop 2>&1); rc=$?
assert_eq "1" "$rc" "a base too far away for two rounds: exit 1"
assert_contains_text "$out" "no merge base" "the failure says why"

echo "# a pull request one commit ahead of a base that moved by 60"
git -C "$W" checkout -q -b near "$BASE"; c near; git -C "$W" push -q "$ORIGIN" near:refs/heads/near
git -C "$W" push -q "$ORIGIN" HEAD:refs/pull/2/head
NEAR=$(git -C "$W" rev-parse HEAD)
checkout "$NEAR" >/dev/null
out=$(cd "$J" && FETCH_BASE_ROUNDS=0 sh "$FETCH" develop 2>&1); rc=$?
assert_eq "1" "$rc" "the base side needs deepening too: no round left fails loudly"
out=$(cd "$J" && sh "$FETCH" develop 2>&1); rc=$?
assert_eq "0" "$rc" "the near pull request resolves"
assert_eq "1" "$(git -C "$J" rev-list --count origin/develop..HEAD)" "its range is one commit"

echo "# --full completes the history"
checkout "$HEAD_SHA" >/dev/null
out=$(cd "$J" && sh "$FETCH" --full 2>&1); rc=$?
assert_eq "0" "$rc" "--full: exit 0"
assert_eq "false" "$(git -C "$J" rev-parse --is-shallow-repository)" "no shallow boundary is left"
assert_eq "61" "$(git -C "$J" rev-list --count "$HEAD_SHA")" "the whole history of the commit is there"
out=$(cd "$J" && sh "$FETCH" --full 2>&1); rc=$?
assert_eq "0" "$rc" "--full on a complete repository is a no-op"

echo "# a complete repository only fetches the base branch"
out=$(cd "$J" && sh "$FETCH" develop 2>&1); rc=$?
assert_eq "0" "$rc" "not shallow: exit 0"
assert_eq "$(git -C "$W" rev-parse develop)" "$(git -C "$J" rev-parse origin/develop)" "origin/develop is current"

finish
