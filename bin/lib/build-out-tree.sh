# shellcheck shell=bash
# The way a build-out is made from the current tree without network (#1037, #1146): the working tree becomes a local
# starter release v9.9.9, and bin/starter-init.sh then creates the build-out from it. Used by bin/tests/build-out-simulation.test.sh
# and bin/build-out-conformance.sh, so both test the same mechanism. Bash 3.2.

# build_out_gitconfig <file>: a Git configuration for the temporary repositories (no user, system or hook configuration of
# the machine reaches them); export it with GIT_CONFIG_GLOBAL and GIT_CONFIG_NOSYSTEM=1.
# No automatic maintenance (#2562): the tree has about as many objects as gc.auto allows loose, so a commit or fetch could start
# `git gc --auto` in the background. That process packs the refs and holds refs/remotes/upstream/main.lock for a moment, in which the
# fetch of the next step fails with "cannot lock ref".
build_out_gitconfig() {
	printf '[gc]\n\tauto = 0\n[maintenance]\n\tauto = false\n' >"$1"
	printf '[user]\n\tname = Test\n\temail = test@example.invalid\n[commit]\n\tgpgsign = false\n[tag]\n\tgpgsign = false\n[core]\n\thooksPath = /dev/null\n[protocol "file"]\n\tallow = always\n' >>"$1"
}

# build_out_upstream <source root> <upstream dir> <scratch dir>: the tracked and untracked-but-not-ignored files of the
# working tree (uncommitted changes are part of the tree under test) become one commit tagged v9.9.9 in <upstream dir>.
build_out_upstream() {
	local root=$1 up=$2 scratch=$3
	mkdir -p "$up"
	(
		cd "$root" || exit 1
		{ git ls-files -z -c -o --exclude-standard; } | tr '\0' '\n' | sort -u >"$scratch/files"
		git ls-files -d | sort -u >"$scratch/deleted"
		comm -23 "$scratch/files" "$scratch/deleted" | tr '\n' '\0' | tar --null -T - -cf - 2>/dev/null | tar -xf - -C "$up"
	)
	git -C "$up" init -q -b main
	git -C "$up" add -A
	git -C "$up" commit -qm 'Current tree'
	git -C "$up" tag v9.9.9
}
