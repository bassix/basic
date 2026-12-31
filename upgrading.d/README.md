# Upgrade notes

When a change requires action by build-outs, add a short `changelog.d/<issue>.upgrade.md` and the full instructions in `upgrading.d/<issue>.upgrade.md`. The fragment check pairs these by issue. The same five filename types as [changelog fragments](../changelog.d/README.md) are accepted here. Tests, documentation and changes without upgrade steps need no upgrade note.

Start with a level-three heading naming the change and issue. Include who is affected, the action and how to verify it. Use links relative to the final root file. Keep the existing history in `UPGRADING.md` untouched. At the [release cut](../docs/release.md) the assembler inserts the dated section in numeric issue order and removes the consumed notes.
