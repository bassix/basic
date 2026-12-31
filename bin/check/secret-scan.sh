#!/bin/bash
# Job `secret-scan` (plan/10-foundation/14-pipeline.md, R-10-19; skill security, secrets and logs; design alignment #2 S):
# gitleaks over the history (CI: SECRET_SCAN_RANGE, e.g. origin/main..HEAD), over staged and changed files
# and over untracked, non-ignored files. Rule set .gitleaks.toml, confirmed false positives .gitleaksignore.
# Output always masked (--redact).
set -u
. "$(dirname "$0")/../lib/common.sh"
. "$(dirname "$0")/affected.sh"

full_history=0
case "${1:-}" in
  '') ;;
  --all-history) full_history=1 ;;
  *) die 'usage: bin/check/secret-scan.sh [--all-history]' ;;
esac
if [ "$full_history" = 1 ]; then
  command -v gitleaks >/dev/null 2>&1 ||
    die 'gitleaks is missing: brew install gitleaks, or install the pinned release listed in docs/versions.md'
  shallow=$(git -C "$BASIC_ROOT" rev-parse --is-shallow-repository) || die 'cannot inspect repository history'
  [ "$shallow" = false ] || die 'Full history requires an unshallow clone with every branch and tag; the lead fetches it first'
  unset CHECK_FILES SECRET_SCAN_RANGE SECRET_SCAN_HISTORY_DIR
fi

# Private customer-name list (#1078): a no-op without .customer-names.local.
"$(dirname "$0")/customer-names.sh" || exit 1

# The tracked top level is an allow-list (#1895): a stray test directory in the root fails here, in every mode and in the CI job.
"$(dirname "$0")/tree-shape.sh" || exit 1

if [ -n "${CHECK_FILES:-}" ] && [ "${CHECK_MODE:-full}" = fast ]; then
	affected_files secret-scan
	[ "${#files[@]}" -gt 0 ] || exit 0
	require_cmd gitleaks
	copy=$(mktemp -d "${TMPDIR:-/tmp}/basic-secrets.XXXXXX") || exit 1
	trap 'rm -rf "$copy"' EXIT
	chmod 700 "$copy"
	for file in "${files[@]}"; do
		case "$file" in .accounts.dist.json) ;; .accounts*) die 'Private QA account files must not appear in the selection' ;; esac
		mkdir -p "$copy/$(dirname "$file")" && cp "$BASIC_ROOT/$file" "$copy/$file" || exit 1
	done
	cd "$BASIC_ROOT" || exit 1
	config=()
	[ ! -f .gitleaks.toml ] || config=(--config="$BASIC_ROOT/.gitleaks.toml")
	rc=0
	gitleaks dir --no-banner --redact ${config[@]+"${config[@]}"} "$copy" || rc=1
	# The index can differ from the working copy; scan its changed content as well.
	gitleaks git --no-banner --redact ${config[@]+"${config[@]}"} --pre-commit --staged . || rc=1
	exit "$rc"
fi

if ! git -C "$BASIC_ROOT" rev-parse --git-dir >/dev/null 2>&1; then
	echo "SKIP secret-scan: not a Git repository"
	exit 0
fi
command -v gitleaks >/dev/null 2>&1 || die "gitleaks is missing (brew install gitleaks, docs/versions.md)"
cd "$BASIC_ROOT" || exit 1
# A private QA file must never be tracked, even when a forced add bypasses .gitignore.
while IFS= read -r private_file; do
  case "$private_file" in
    ''|.accounts.dist.json) ;;
    *) die "Private QA account files must not appear in the index or Git history" ;;
  esac
done < <(git ls-files -- ':(top,glob).accounts*')
# The former public template is valid historical source, even after its current filename is retired.
history_files=''
if git rev-parse --verify HEAD >/dev/null 2>&1; then
  # CI (#1741): the checkout is shallow, so a pull request reads every branch and tag from a separate bare repository
  # without file contents (fetch-base.sh --history; the run commit is walked explicitly, `--all` covers refs only); a missing or unreadable one is a failure, never a narrower check.
  if [ -n "${SECRET_SCAN_HISTORY_DIR:-}" ]; then
    [ -d "$SECRET_SCAN_HISTORY_DIR" ] || die "SECRET_SCAN_HISTORY_DIR is set but is not a directory"
    run_sha=$(git rev-parse HEAD) || die "no commit under test"
    git --git-dir="$SECRET_SCAN_HISTORY_DIR" cat-file -e "$run_sha^{commit}" 2>/dev/null ||
      die "the history store does not hold the commit under test; the private file check would be vacuous"
    history_files=$(git --git-dir="$SECRET_SCAN_HISTORY_DIR" log --all "$run_sha" --full-history --no-renames --format= --name-only -- ':(top,glob).accounts*') ||
      die "the history for the private file check cannot be read"
  else
    history_files=$(git log --all --full-history --no-renames --format= --name-only -- ':(top,glob).accounts*') || die "git log failed in the private file check"
  fi
fi
while IFS= read -r private_file; do
  case "$private_file" in
    ''|.accounts.json.dist|.accounts.dist.json) ;;
    *) die "Private QA account files must not appear in the index or Git history" ;;
  esac
done <<<"$history_files"
config=''
[ -f .gitleaks.toml ] && config="--config=$BASIC_ROOT/.gitleaks.toml"
rc=0
if [ -n "${SECRET_SCAN_RANGE:-}" ]; then
	gitleaks git --no-banner --redact ${config:+"$config"} --log-opts="$SECRET_SCAN_RANGE" . || rc=1
else
	gitleaks git --no-banner --redact ${config:+"$config"} --log-opts='--all HEAD' . || rc=1
fi
gitleaks git --no-banner --redact ${config:+"$config"} --pre-commit . || rc=1
gitleaks git --no-banner --redact ${config:+"$config"} --pre-commit --staged . || rc=1
copy=$(mktemp -d "${TMPDIR:-/tmp}/basic-secrets.XXXXXX")
trap 'rm -rf "$copy"' EXIT
chmod 700 "$copy"
count=0
git ls-files -z --others --exclude-standard | while IFS= read -r -d '' file; do
	mkdir -p "$copy/$(dirname "$file")"
	cp "$file" "$copy/$file"
done
count=$(cd "$copy" && find . -type f | wc -l | tr -d ' ')
if [ "$count" -gt 0 ]; then
	(cd "$copy" && gitleaks dir --no-banner --redact ${config:+"$config"} .) || rc=1
fi
echo "untracked files checked: $count"
exit "$rc"
