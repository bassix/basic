# Navigation roots

`/api/admin/navigation/roots` exposes Navigation-owned descriptors (including empty roots); reads and writes need `navigation.write`. Create/label/order use a consumer revision; technical keys, consumer and purpose are server-owned. Existing Navigation operations accept an optional `root`; omission means `nav:main`. Entries, parents, anchors, menu revision and preview are scoped to that root, and changing selection never transfers an entry. Only `nav:main` is bound to the public header; other roots are editable and previewable but unbound.

Removal reads `/{key}/removal`, then confirms catalog revision, tree revision and usage digest at `/{key}/remove`, removing the selected placements in postorder (targets and other roots remain). The main root offers clear instead of deletion; confirming an absent main root initializes an empty structural key, so the public fallback disappears and seeding never restores entries.
