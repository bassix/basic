#!/bin/bash
# .github/ (#1997): pull requests of strangers run without secrets, with a token that may only read and without foreign actions.
# A text check of the files, like release-workflow.test.sh; whether GitHub runs them is seen there.
. "$(dirname "$0")/lib.sh"
WF="$T_ROOT/.github/workflows/pull-request.yml"
CI="$T_ROOT/.gitea/workflows/ci.yml"
code() { grep -vE '^[[:space:]]*#' "$WF"; }

assert_eq "pull-request.yml" "$(ls "$T_ROOT/.github/workflows")" "there is one workflow"
assert_eq "pull_request:" "$(code | sed -n '/^on:/,/^[a-z]/p' | grep -E '^  [a-z_]+:' | tr -d ' ')" "it runs for pull requests only, never with the rights of the target"
assert_eq "contents: read" "$(code | sed -n '/^permissions:/,/^$/p' | sed -n 's/^  //p')" "the token may read the content and nothing else"
assert_eq 1 "$(code | grep -c 'permissions:')" "no job widens the rights"
for word in 'secrets\.' 'github\.token' 'GITHUB_TOKEN' 'uses:' 'vars\.' 'pull_request_target' 'actions/cache'; do
	assert_eq 0 "$(code | grep -c -- "$word")" "no $word"
done
assert_eq "ubuntu-latest" "$(code | sed -n 's/^    runs-on: //p' | sort -u)" "only the runners of GitHub"
# Text of the pull request (title, branch, description) in a command would be code of a stranger with our rights.
# The complete list of expressions, so another way to write a secret or a variable (brackets, toJSON) is red as well.
assert_eq '${{ github.event.pull_request.number }}' "$(code | grep -oE '\$\{\{.*\}\}' | sort -u)" "the only expression is the number of the pull request, so none of its text reaches a command"
assert_eq "    if: github.repository == 'bassix/basic'" "$(code | grep -E '^ *(- )?if:' | sort -u)" "and the only condition is the name of the repository"
jobs=$(code | grep -cE '^    runs-on:')
assert_eq "$jobs" "$(code | grep -c "if: github.repository == 'bassix/basic'")" "projects built on basic do not run it"
code | sed -n 's/^      image: //p' >"$T_DIR/images"
assert_eq "$jobs" "$(grep -cE '@sha256:[0-9a-f]{64}$' "$T_DIR/images")" "every image is pinned by its digest"
while IFS= read -r image; do assert_contains "$CI" "$image" "$image is the image of the complete pipeline"; done <"$T_DIR/images"
code | grep -oE '(bin|\.gitea/scripts)/[a-z/-]+\.sh' | sort -u >"$T_DIR/scripts"
while IFS= read -r script; do
	[ -x "$T_ROOT/$script" ] && pass "$script exists" || fail "$script exists"
done <"$T_DIR/scripts"
# English is enough from a contributor; the maintainers add the translations of the handbook (CONTRIBUTING.md).
assert_not_contains "$T_DIR/scripts" 'changelog-fragment' "the check does not demand the translations of the handbook"

assert_contains "$T_ROOT/.github/ISSUE_TEMPLATE/config.yml" 'security/advisories/new' "the choice of forms leads to the private report"
assert_contains "$T_ROOT/SECURITY.md" 'https://github.com/bassix/basic/security/advisories/new' "SECURITY.md names the same place"
finish
