# Changelog fragments

Every pull request to `develop` that changes what a visitor, an operator or a developer of the starter can notice adds one
file here instead of editing `CHANGELOG.md`. Two pull requests then never conflict on the changelog (#1075).

Build-outs (`.starter.lock` exists) append their own entries to `docs/project/changelog.md`, an existing build-out
path. This directory and the assembled `CHANGELOG.md` describe starter releases only. Follow [Release of a project](../docs/build-out-guide.md#release-of-a-project) for the release entry format.

- Name: `<issue>.<type>.md`, for example `1075.changed.md`. The type is `added`, `changed`, `fixed`, `security` or
  `upgrade` (the section "Upgrade notes").
- Pair `<issue>.upgrade.md` with [full instructions](../upgrading.d/README.md) for the same issue. The release cut assembles these in `UPGRADING.md` and consumes both sets of fragments.
- Content: one or more entry lines in the style of `CHANGELOG.md`, each a list item (a leading dash; the assembler adds it to a first line that lacks one) and ending with the issue
  number in parentheses. Several entries of one issue go into the same file; a second type needs a second file.
- A closed security hole gets one general sentence and no details ([Closed security holes](../docs/release.md#closed-security-holes)).
- A change of only tests or documents needs no fragment (`bin/check/changelog-fragment.sh` warns otherwise).
- `CHANGELOG.md` is edited only on `release/*` branches. The release cut runs `bin/changelog-assemble.sh vX.Y.Z`, which
  writes the dated section (subsections Added, Changed, Fixed, Security, Upgrade notes; entries sorted by issue number),
  deletes the fragments and refuses to run twice for one version.
- `_intro.md` (optional) holds the one-paragraph introduction of the next release; the script puts it under the heading
  and deletes it.
