#!/bin/bash
# Creates a build-out (customer project) from a starter release tag (R-41-10, #583).
# Usage: bin/starter-init.sh <name> <target-remote> [--tag vX.Y.Z] [--upstream <url>] [--dir <path>]
#   <name>           lower-case project name (letters, digits, hyphens); also the default directory
#   <target-remote>  the customer repository, becomes `origin` (nothing is pushed)
#   --tag            starter release tag, default: the highest vX.Y.Z of the upstream
#   --upstream       starter repository, default: $STARTER_UPSTREAM, else the repository this checkout came from (its remote
#                    `upstream` in a build-out, otherwise `origin`), else https://github.com/bassix/basic.git
#   --dir            target directory, default ./<name>; must not exist
#   --number NN      project number 03-99 = port block 1NN00-1NN99 (default: the lowest free block on this machine)
# Steps: clone the tag, `upstream` = starter, `origin` = customer repository, .starter.lock (tag and commit), .gitattributes, README
# header, design/tokens.json from design/tokens.default.json, default pages copied to frontend/libs/project/pages and
# entered in routes.ts, content/project/legal/ empty; one commit on `main`. The starter articles are removed. New files belong to the build-out.
set -u
. "$(dirname "$0")/lib/common.sh"
. "$(dirname "$0")/lib/build-out-pages.sh"
. "$(dirname "$0")/lib/build-out-openapi.sh"
. "$(dirname "$0")/lib/starter.sh"
starter_name=starter-init
starter_no_git_cleanup
require_cmd git perl jq
usage='Usage: bin/starter-init.sh <name> <target-remote> [--tag vX.Y.Z] [--upstream <url>] [--dir <path>] [--number NN]'

name=${1:-} remote=${2:-}
[ $# -ge 2 ] || die "$usage"
shift 2
tag='' upstream=${STARTER_UPSTREAM:-} dir='' number=''
while [ $# -gt 0 ]; do
	[ $# -ge 2 ] || die "$usage"
	case "$1" in
		--tag) tag=$2 ;;
		--upstream) upstream=$2 ;;
		--dir) dir=$2 ;;
		--number) number=$2 ;;
		*) die "$usage" ;;
	esac
	shift 2
done
case "$name" in '' | -* | *[!a-z0-9-]*) die "Name: lower-case letters, digits and hyphens ($usage)" ;; esac
case "$remote" in '' | -*) die "Target remote missing or invalid ($usage)" ;; esac
# The starter is where this script came from (#1997): a clone of GitHub, of a mirror or of an internal server keeps its own source.
if [ -z "$upstream" ]; then
	source_remote=origin
	[ ! -f "$BASIC_ROOT/.starter.lock" ] || source_remote=upstream
	upstream=$(git -C "$BASIC_ROOT" config --get "remote.$source_remote.url" 2>/dev/null || true)
	upstream=${upstream:-https://github.com/bassix/basic.git}
fi
case "$upstream" in '' | -*) die "Upstream invalid ($usage)" ;; esac
# A URL with a password would reach the Git process list, error output and the README: use SSH or a credential helper.
for url in "$remote" "$upstream"; do
	case "$url" in *://*:*@* | http://*@* | https://*@*) die "Repository URLs must not contain credentials (use SSH or a Git credential helper)" ;; esac
done
dir=${dir:-$name}
[ ! -e "$dir" ] || die "$dir exists already"

if [ -z "$tag" ]; then
	tag=$(git ls-remote --tags --refs "$upstream" 'v*' 2>/dev/null | sed 's|.*refs/tags/||' |
		grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | sort -t. -k1.2,1n -k2,2n -k3,3n | tail -n 1)
	[ -n "$tag" ] || die "No release tag vX.Y.Z found in $upstream"
fi
case "$tag" in v[0-9]*.[0-9]*.[0-9]*) ;; *) die "Tag: vX.Y.Z or a test pre-tag vX.Y.Z-test.N" ;; esac
case "$tag" in *[!A-Za-z0-9.-]*) die "Tag contains invalid characters" ;; esac

# From here on every failing command ends the script; the trap removes the half-built clone.
set -e
# The clone is built beside the target and moved into place at the end, so a failure leaves nothing behind.
parent=$(dirname "$dir")
mkdir -p "$parent"
dir=$(cd "$parent" && pwd)/$(basename "$dir")
parent=$(dirname "$dir")
work=$(mktemp -d "$parent/.starter-init.XXXXXX") || die "Cannot create a work directory in $parent"
trap 'rm -rf "$work"' EXIT
repo="$work/$name"
git -c advice.detachedHead=false clone -q --branch "$tag" "$upstream" "$repo" || die "Tag $tag cannot be cloned from $upstream"
cd "$repo" || die "Clone missing"
for need in .starter.json design/tokens.default.json frontend/libs/project/pages/routes.ts \
	frontend/libs/core/pages-default/start; do
	[ -e "$need" ] || die "$tag is not a starter release this script can initialize: $need is missing"
done

git remote rename origin upstream >/dev/null
git remote add origin "$remote"
git checkout -q -b main

# Initial state, byte-compared by the update (R-41-06) and read by starter-check.sh.
# upstreamCommit is what starter-check.sh diffs against offline: it stays in the history of this repository (#1090).
printf '{\n  "upstreamTag": "%s",\n  "upstreamCommit": "%s",\n  "overrides": []\n}\n' "$tag" "$(git rev-parse "$tag^{commit}")" >.starter.lock

printf '%s\n' '# Build-out paths: a starter update never overwrites them (R-41-06; bin/starter-update.sh sets the driver).' >.gitattributes
jq -er '.buildOutPaths[] | strings | select(length > 0 and (test("[[:space:]]") | not))' .starter.json |
	while IFS= read -r path; do printf '%s merge=ours\n' "$path"; done >>.gitattributes
[ "$(grep -c 'merge=ours' .gitattributes)" -gt 0 ] || die ".starter.json names no build-out paths"

cp design/tokens.default.json design/tokens.json

# Copy the start page without its specs. Contact, legal and style guide routes stay in Core.
seed_build_out_pages || die "default page seed or route rewrite failed"
seed_build_out_openapi || die "exported API contract seed failed"

# Remove the presentation of the starter (its articles, pictures and version posts) and the example block from the generated project.
rm -f backend/src/Project/Content/DemoBlock.php \
	frontend/libs/project/blocks/demo-block.ts frontend/libs/project/blocks/demo-block.scss \
	frontend/libs/project/blocks/demo-block.spec.ts frontend/libs/project/blocks/block-samples.spec.ts
starter_load_presentation "$(cat .starter.json)"
rm -rf -- ${presentation[@]+"${presentation[@]}"} frontend/libs/project/blocks/demo-block
if [ -f frontend/libs/project/blocks/index.ts ]; then
	cp "$BASIC_ROOT/bin/starter-seeds/blocks.ts" frontend/libs/project/blocks/index.ts
fi
legacy=frontend/tools/eslint/component-layout-legacy.json
if [ -f "$legacy" ] && jq -e 'has("libs/project/blocks/demo-block.ts")' "$legacy" >/dev/null; then
	jq 'del(.["libs/project/blocks/demo-block.ts"])' "$legacy" >"$legacy.new"
	mv "$legacy.new" "$legacy"
fi

# The site name (header wordmark, footer copyright) is the project name, like APP_NAME (#1155). Older tags lack the file.
site=frontend/libs/project/site.ts
if [ -f "$site" ]; then
	NAME=$name perl -pi -e 's/^(export const SITE_NAME = )\x27basic\x27;/$1\x27$ENV{NAME}\x27;/; s/^(export const STARTER_PRESENTATION = )true;/$1false;/' "$site"
fi

# The complete nightly run gets a minute of its own: projects on the same runners would else all begin at the starter's (#3037).
# A release without the exception, or without such a line, keeps its time: its own starter-check would refuse another one.
if [ -f "$starter_pipeline" ] && grep -q '^starter_only_nightly()' bin/lib/starter.sh 2>/dev/null &&
	starter_set_nightly "$starter_pipeline" "$(starter_nightly_minute "$name")"; then
	git add "$starter_pipeline"
fi

# Seed identity from the same project name; runtime identity remains operator-editable in Settings.
mkdir -p backend/config/project
printf 'parameters:\n    app.site_name: "%s"\n' "$name" >backend/config/project/services.yaml

mkdir -p content/project/legal
: >content/project/legal/.gitkeep

{
	printf '# %s\n\n' "$name"
	printf '> Customer project built on the basic starter %s (%s). Only the build-out paths of `.starter.json` are\n' "$tag" "$upstream"
	printf '> changed here; starter updates arrive with `bin/starter-update.sh`, the guard is `bin/starter-check.sh`.\n\n---\n\n'
	# The quick start of a project clones the project, not the starter.
	CLONE="git clone $remote $name && cd $name" perl -pe 's{^git clone \S+(?: basic)? && cd basic$}{$ENV{CLONE}}' README.md
} >README.md.new
mv README.md.new README.md

git add -A .starter.lock .gitattributes design/tokens.json README.md frontend/libs/project/pages \
	content/project/legal/.gitkeep docs/project/api/openapi.json
[ ! -f "$site" ] || git add "$site"
git add backend/config/project/services.yaml
for path in ${presentation[@]+"${presentation[@]}"} backend/src/Project/Content/DemoBlock.php frontend/libs/project/blocks "$legacy"; do
	if [ -e "$path" ] || git ls-files --error-unmatch "$path" >/dev/null 2>&1; then
		git add -A -- "$path"
	fi
done
git commit -q -m "chore(starter): initialize $name from starter $tag" || die "Initial commit failed (git user.name and user.email set?)"

# The local environment (.env, ignored) with this project's name, port block, EDGE subnet and Gitea repository, so that a
# second stack beside the starter's or another build-out's does not collide (#1030). Older tags lack the script.
mv "$repo" "$dir"
info "Build-out $name created in $dir from starter $tag (origin $remote, upstream $upstream)."
if [ -x "$dir/bin/project-env.sh" ]; then
	"$dir/bin/project-env.sh" "$name" --remote "$remote" ${number:+--number "$number"} \
		|| die "$dir was created, but its local environment could not be derived; run bin/project-env.sh $name --remote $remote there"
else
	info "Note: $tag has no bin/project-env.sh. Set APP_NAME, the port block and EDGE_SUBNET/EDGE_CADDY_ADDR/EDGE_NGINX_ADDR in .env by hand (docs/operations.md)."
fi
info "Next: cd $dir && make setup (it starts and seeds the stack; check the ports and subnet above)"
