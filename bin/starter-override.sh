#!/bin/bash
# Copy a Core template into Project and record its upstreamTag as checkedAt.
# starter-check.sh --overrides reports later starter changes; --yes confirms review.
set -u
set -o pipefail
. "$(dirname "$0")/lib/common.sh"
. "$(dirname "$0")/lib/starter.sh"
starter_name=starter-override
usage='Usage: bin/starter-override.sh <core-path> [--root <dir>]'
core=${1:-}
[ "$#" -gt 0 ] || die "$usage"
shift
root=$(cd "$(dirname "$0")/.." && pwd)
if [ "$#" -gt 0 ]; then
	[ "$#" -eq 2 ] && [ "$1" = --root ] && [ -n "$2" ] || die "$usage"
	root=$2
fi
[ -d "$root" ] || die 'starter-override: root directory does not exist'
cd "$root" || die 'starter-override: cannot enter root directory'
[ -f .starter.lock ] || die 'starter-override: not a build-out (.starter.lock is missing)'
[ ! -L .starter.lock ] || die 'starter-override: lock must not be a symlink'
require_cmd git jq
export GIT_OPTIONAL_LOCKS=0 GIT_LITERAL_PATHSPECS=1
starter_valid_path "$core" || die 'starter-override: invalid relative path'
case "$core" in */core/*) ;; *) die 'starter-override: path must contain /core/' ;; esac
starter_mail_leaf HEAD "$core" core || die 'starter-override: cannot resolve template'
legacy=''
if [[ $core =~ ^backend/templates/core/mail/[a-z]+/([a-z0-9_-]+\.[a-z][a-z]\.(html|txt)\.twig)$ ]]; then
	legacy=backend/templates/project/mail/${BASH_REMATCH[1]}
	starter_no_symlinks "$legacy" && [ ! -e "./$legacy" ] || die 'starter-override: flat project override already exists or is unsafe'
fi
project=${core/\/core\//\/project\/}
starter_no_symlinks "$core" && starter_no_symlinks "$project" || die 'starter-override: symlinks are not allowed'
[ -f "./$core" ] && git ls-files --error-unmatch -- "$core" >/dev/null 2>&1 ||
	die 'starter-override: core must be an existing tracked file'
[ ! -e "./$project" ] || die "starter-override: project file already exists: $project"
tag=$(jq -er '.upstreamTag | strings | select(length > 0)' .starter.lock) || die 'starter-override: invalid upstreamTag'
starter_load_manifest "$tag"
! starter_is_build_path "$core" || die 'starter-override: core is a build-out path'
starter_is_build_path "$project" || die 'starter-override: project is not a build-out path'
jq -e --arg project "$project" --arg core "$core" --arg legacy "$legacy" '(.overrides | type == "array") and
	all(.overrides[]; .project != $project and .core != $core and ($legacy == "" or .project != $legacy))' .starter.lock >/dev/null ||
	die 'starter-override: duplicate mapping or invalid overrides'
tmp=$(mktemp .starter.lock.XXXXXX) || die 'starter-override: cannot create temporary lock'
copied=0
trap 'rm -f "$tmp"; if [ "$copied" -eq 1 ]; then rm -f "./$project"; fi' EXIT
jq --arg project "$project" --arg core "$core" --arg tag "$tag" \
	'.overrides += [{project: $project, core: $core, checkedAt: $tag}]' .starter.lock >"$tmp" || die 'starter-override: cannot prepare lock'
mkdir -p "./${project%/*}" || die 'starter-override: cannot create parent directories'
(set -C; cat "./$core" >"./$project") || die 'starter-override: cannot copy core file (project may already exist)'
copied=1
mv -f "$tmp" .starter.lock || die 'starter-override: cannot rewrite lock'
copied=0
printf 'starter-override: copied %s -> %s; recorded checkedAt %s\n' "$core" "$project" "$tag"
