#!/bin/bash
# Creates the worktree of one issue the way every lane starts its work (#517): .cache/worktrees/<issue> on
# <type>/<issue>-<short-name> from origin/develop (a hotfix from origin/main), the shared .env linked, the local agent
# configuration prepared and a current Graphify index built.
# Usage: bin/worktree.sh <issue> <short-name> [feature|fix|hotfix]   (also: make worktree ARGS="<issue> <short-name>")
set -u
. "$(dirname "$0")/lib/common.sh"
. "$(dirname "$0")/lib/resource-gate.sh"
require_cmd git
usage='Usage: bin/worktree.sh <issue> <short-name> [feature|fix|hotfix]'
issue=${1:-} name=${2:-} type=${3:-feature}
[ $# -le 3 ] || die "$usage"
[[ "$issue" =~ ^[1-9][0-9]*$ ]] || die "$usage"
case "$name" in '' | -* | *- | *--* | *[!a-z0-9-]*) die "Short name: lower-case letters, digits and single hyphens ($usage)" ;; esac
case "$type" in feature | fix) base=develop ;; hotfix) base=main ;; *) die "$usage" ;; esac
main=$(main_root)
tree="$main/.cache/worktrees/$issue"
branch="$type/$issue-$name"
[ ! -e "$tree" ] || die "$tree exists already; work there or remove it with make tidy"
git -C "$main" fetch -q origin "+refs/heads/$base:refs/remotes/origin/$base" || die "origin/$base cannot be fetched"
git -C "$main" worktree add -q -b "$branch" "$tree" "refs/remotes/origin/$base" || die "Worktree $tree not created"
if [ -e "$main/.env" ]; then ln -s ../../../.env "$tree/.env"; fi
if [ -x "$tree/bin/agent-setup.sh" ]; then BASIC_GRAPHIFY=0 "$tree/bin/agent-setup.sh" >/dev/null; fi
graphify_ensure "$tree"
resource_warn_worktrees "$main" || die "Cannot check worktree emergency threshold"
info "Worktree ready: $tree on $branch from origin/$base"
