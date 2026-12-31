#!/bin/bash
# Execute the workflow checkout steps with fake git: no network, credentials or repository mutations (#1833).
. "$(dirname "$0")/lib.sh"
unset GITHUB_TOKEN GITEA_TOKEN
export GITHUB_TOKEN='checkout-canary-[a]*&/one' GITEA_TOKEN='checkout-canary-[b]*&/two'
export GITHUB_SERVER_URL=https://gitea.invalid GITHUB_REPOSITORY=example/basic GITHUB_SHA=abc123
export RETRY_STATE="$T_DIR/state" RETRY_MESSAGE RETRY_FAILURES RETRY_TOKEN
mkdir -p "$T_DIR/stubs" "$T_DIR/job"
cat >"$T_DIR/stubs/git" <<'SH'
#!/bin/sh
case "$*" in
  *' fetch '*)
    printf '%s\n' "${GIT_TERMINAL_PROMPT:-unset}" >>"$RETRY_STATE/prompts"
    count=$(wc -l <"$RETRY_STATE/prompts" | tr -d ' ')
    printf '%s\n' "$*" >>"$RETRY_STATE/fetches"
    if [ "$count" -le "$RETRY_FAILURES" ]; then
      printf '%s\n' "$RETRY_MESSAGE" >&2
      printf 'remote: %s %s\n' "$RETRY_TOKEN" "$RETRY_TOKEN" >&2
      exit 128
    fi
    ;;
  checkout*) printf '%s\n' "$*" >>"$RETRY_STATE/checkouts" ;;
esac
SH
cat >"$T_DIR/stubs/sleep" <<'SH'
#!/bin/sh
printf '%s\n' "$1" >>"$RETRY_STATE/sleeps"
SH
chmod +x "$T_DIR/stubs/git" "$T_DIR/stubs/sleep"
export PATH="$T_DIR/stubs:$PATH"

checkout_run() {
  rm -rf "$RETRY_STATE"
  mkdir -p "$RETRY_STATE"
  run sh -c 'cd "$1" && sh "$2"' sh "$T_DIR/job" "$T_DIR/$workflow.sh"
}
# sleeps_in_bands prints the band (10 s per attempt, jitter 0 to 9) of every recorded sleep, or the wrong value itself.
sleeps_in_bands() {
  local out='' n=0 s
  while read -r s; do
    n=$((n + 1))
    if [ "$s" -ge $((10 * n)) ] && [ "$s" -le $((10 * n + 9)) ]; then out="$out $((10 * n))-$((10 * n + 9))"; else out="$out bad:$s"; fi
  done <"$RETRY_STATE/sleeps"
  echo "${out# }"
}
attempts() { wc -l <"$RETRY_STATE/prompts" | tr -d ' '; }
no_tokens() {
  if grep -Fq -e "$GITHUB_TOKEN" -e "$GITEA_TOKEN" "$T_OUT" "$T_ERR"; then
    fail "$workflow: diagnostics leaked a token canary"
  else
    pass "$workflow: diagnostics redact both token canaries"
  fi
}

for workflow in ci cd release production; do
  RETRY_TOKEN=$GITHUB_TOKEN
  case "$workflow" in release|production) RETRY_TOKEN=$GITEA_TOKEN ;; esac
  awk '
    /^      - (&checkout|name: Checkout)/ { on = 1; next }
    on && /^        run: \|/ { body = 1; next }
    body && /^      - / { exit }
    body { sub(/^          /, ""); print }
  ' "$T_ROOT/.gitea/workflows/$workflow.yml" >"$T_DIR/$workflow.sh"
  [ -s "$T_DIR/$workflow.sh" ] && pass "$workflow: checkout found" || fail "$workflow: checkout missing"
  run sh -n "$T_DIR/$workflow.sh"
  assert_rc 0 "$workflow: checkout shell syntax"
  awk '/^fetch_with_retry\(\)/ { on = 1 } on { print } on && /^}/ { exit }' \
    "$T_DIR/$workflow.sh" >"$T_DIR/$workflow-retry.sh"
  if [ "$workflow" != ci ]; then
    run cmp "$T_DIR/ci-retry.sh" "$T_DIR/$workflow-retry.sh"
    assert_rc 0 "$workflow: retry logic is identical to CI"
  fi

  RETRY_FAILURES=6
  while IFS= read -r RETRY_MESSAGE; do
    checkout_run
    assert_rc 1 "$workflow: authentication refusal exits 1"
    assert_eq 1 "$(attempts)" "$workflow: authentication refusal fetches once"
    assert_contains "$T_ERR" 'Checkout refused by Gitea: the job token is no longer valid (cancelled or expired run)' "$workflow: refusal is explained"
    assert_contains "$T_ERR" "$RETRY_MESSAGE" "$workflow: fetch diagnostic is retained"
    [ ! -f "$RETRY_STATE/sleeps" ] && [ ! -f "$RETRY_STATE/checkouts" ] && \
      pass "$workflow: refusal never sleeps or checks out" || fail "$workflow: refusal continued"
    assert_eq 0 "$(cat "$RETRY_STATE/prompts")" "$workflow: fetch cannot prompt"
    no_tokens
  done <<'MESSAGES'
fatal: unable to access repository: The requested URL returned error: 401
fatal: unable to access repository: The requested URL returned error: 403
fatal: HTTP/2 401 Unauthorized
fatal: HTTP 403 Forbidden
fatal: Authentication failed for repository
fatal: could not read Username for repository
fatal: terminal prompts disabled
MESSAGES

  RETRY_MESSAGE='fatal: RPC failed; HTTP 503 service unavailable'
  RETRY_FAILURES=2
  checkout_run
  assert_rc 0 "$workflow: two transport errors then success"
  assert_eq 3 "$(attempts)" "$workflow: transport recovery takes three attempts"
  assert_eq "10-19 20-29" "$(sleeps_in_bands)" "$workflow: increasing retry delays, 10 s per attempt plus up to 9 s of jitter (#1883)"
  assert_eq $'0\n0\n0' "$(cat "$RETRY_STATE/prompts")" "$workflow: every fetch disables prompts"
  assert_contains "$T_ERR" "$RETRY_MESSAGE" "$workflow: transport diagnostics are printed"
  assert_file "$RETRY_STATE/checkouts" "$workflow: success reaches checkout"
  no_tokens
  if [ "$workflow" = release ] || [ "$workflow" = production ]; then
    assert_contains "$RETRY_STATE/fetches" '+refs/heads/main:refs/remotes/origin/main +refs/tags/*:refs/tags/* abc123' "$workflow: provenance history is preserved"
    assert_contains "$RETRY_STATE/checkouts" '--detach abc123' "$workflow: checks out the run commit"
  else
    assert_contains "$RETRY_STATE/fetches" '--no-tags --depth 1 origin abc123' "$workflow: one-commit fetch is preserved"
    assert_contains "$RETRY_STATE/checkouts" '--detach FETCH_HEAD' "$workflow: checks out the fetched commit"
  fi

  RETRY_FAILURES=6
  checkout_run
  assert_rc 1 "$workflow: persistent transport error exits 1"
  assert_eq 6 "$(attempts)" "$workflow: transport retries remain bounded at six"
  assert_eq "10-19 20-29 30-39 40-49 50-59" "$(sleeps_in_bands)" "$workflow: all five delays are preserved, each in its band"
  assert_contains "$T_ERR" 'Checkout failed after 6 attempts for abc123' "$workflow: exhausted retries are explained"
done
finish
