# Pages membership writes

For `/api/admin/pages`, `page.members` is an optional array of unique existing Page IDs. Omitting it on an update that keeps the kind preserves the selection; an explicit array replaces it, `[]` clears it; `null`, non-arrays and invalid members are rejected. A new listing without `members` starts empty. A kind change without `members` means an empty selection, so the `confirmMembershipRemoval` guard applies when saved membership would be discarded.
