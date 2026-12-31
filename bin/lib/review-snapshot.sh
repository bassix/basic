# shellcheck shell=bash
# Immutable source facts: no PR checkout, mutable PR diff/files/commits endpoint,
# shared object-store writes, external diff driver or text conversion.
flow_snapshot() (
	local metadata=$1 directory=$2 head base remote objects ancestor file commit commits key
	for key in $(env | sed -n -E 's/^(GIT_[A-Za-z0-9_]*)=.*/\1/p'); do unset "$key"; done
	export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_NO_REPLACE_OBJECTS=1 GIT_TERMINAL_PROMPT=0
	export GIT_SSH_COMMAND='ssh -o BatchMode=yes'
	head=$(jq -r .head.sha "$metadata") || return 1
	base=$(jq -r .base.sha "$metadata") || return 1
	printf '%s\n%s\n' "$head" "$base" | grep -Eqv '^[0-9a-f]{40}$' && return 1
	remote=$(git -C "$BASIC_ROOT" remote get-url origin) || return 1
	objects="$directory/objects.git"
	git init -q --bare --template= "$objects" || return 1
	git --git-dir="$objects" -c core.hooksPath=/dev/null fetch -q --no-tags --no-write-fetch-head "$remote" "$head" "$base" || return 1
	[ "$(git --git-dir="$objects" cat-file -t "$head")" = commit ] || return 1
	[ "$(git --git-dir="$objects" cat-file -t "$base")" = commit ] || return 1
	ancestor=$(git --git-dir="$objects" merge-base "$base" "$head") || return 1
	git --git-dir="$objects" diff --no-ext-diff --no-textconv --no-renames --binary --full-index "$ancestor" "$head" >"$directory/diff" || return 1
	git --git-dir="$objects" diff --no-ext-diff --no-textconv --no-renames --name-only -z "$ancestor" "$head" >"$directory/paths" || return 1
	: >"$directory/files.jsonl"
	while IFS= read -r -d '' file; do
		jq -n --arg f "$file" '{filename:$f}' >>"$directory/files.jsonl" || return 1
	done <"$directory/paths"
	jq -s . "$directory/files.jsonl" >"$directory/files.json" || return 1
	commits=$(git --git-dir="$objects" rev-list "$ancestor..$head") || return 1
	: >"$directory/commits.jsonl"
	for commit in $commits; do
		# This immutable endpoint preserves Gitea account attribution in addition
		# to the Git names/emails, and must return the requested object identity.
		gitea_api GET "$REPO/commits/$commit" >"$directory/commit.json" || return 1
		jq -e --arg s "$commit" '.sha == $s' "$directory/commit.json" >/dev/null || return 1
		cat "$directory/commit.json" >>"$directory/commits.jsonl" || return 1
		printf '\n' >>"$directory/commits.jsonl"
	done
	jq -s . "$directory/commits.jsonl" >"$directory/commits.json" || return 1
	commits_valid "$directory/commits.json" || return 1
	jq -n --arg h "$head" --arg b "$base" --arg m "$ancestor" --arg t "$(jq -r .base.ref "$metadata")" \
		'{head:$h,base:$b,merge_base:$m,target:$t}' >"$directory/source.json"
)
