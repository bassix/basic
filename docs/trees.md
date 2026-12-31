# Reusable trees (#773)

`Shared\Application\Trees` owns structure only. Categories are its first consumer (#758); navigation (#774) is not implemented. A consumer stores its labels, translations and URLs separately and references a stable `tree_node.id`.

`tree_key` stores the bounded ASCII key and revision. `tree_node` stores a UUID, key, nullable parent, dense sibling `sort_order`, `lft`, `rgt` and `depth`. Ordinary foreign keys retain key/parent identities; the service requires the parent and every anchor to belong to the selected key. Read-only XML metadata keeps schema tooling aligned with the DBAL writer.

For N nodes, endpoints are exactly1…2N, left is smaller than right, and intervals are nested or disjoint. The immediate enclosing interval is the parent; root depth is0. Sibling order is dense and follows traversal order. Writes rebuild positions from adjacency/order, update existing IDs in place and touch only one key. This favors small website hierarchies: linear numbering after sibling ordering, with a full-tree write per mutation.

## Consumer API

```php
$trees->run('blog:categories', function () use ($trees, $categoryId, $parentNodeId): void {
    // Authorize and validate the request before entering; confirm destructive choices in the UI.
    $trees->insertChild('blog:categories', $categoryId, $parentNodeId);
    // Save category content/reference on this same application connection.
});
```

The same service can later use `nav:main`; it never reads a category or menu label. No navigation implementation is included.

- `insertChild(key, id, parentId=null, beforeId=null)` appends unless a destination sibling is supplied.
- `insertSibling(key, id, siblingId, before=false)` inserts immediately before/after an existing sibling.
- `moveSubtree(key, id, parentId, beforeId=null)` retains descendants and refuses cycles.
- `reorder(key, parentId, ids)` requires the exact sibling set once each.
- `delete(key, id, TreeChildPolicy::MoveUp)` promotes children at the deleted node's position.
- `delete(key, id, TreeChildPolicy::Reassign, targetId)` appends children to the explicit target (null means roots); choosing the existing parent retains their position at the removed node.
- `nodes(key)` reads the complete forest in traversal order with one bound query.
- `subtree`, `ancestors` and `breadcrumb` each use one bound query; subtree/breadcrumb include self, ancestors does not. Results are scalar `TreePosition` snapshots in traversal order. Unknown anchors return an empty list; consumers check their domain record to decide404.

Call `run(key, callback)` **before** opening a consumer transaction, and put domain reassignment/history/deletion in that callback. Individual mutations also open this scope. Same-key nested calls join it; cross-key mutation is refused. Acquire a media/application lock first if the consumer needs one, never inside an already-held tree lock. Domain entities referencing a node must be deleted/reassigned before deleting that node. Structural validation failures do not authorize destructive choices or replace the consumer's confirmation.

## Concurrency and failures

The existing Symfony `LockFactory` uses key `tree:<key>`, a900-second lease and a maximum5-second acquisition wait. Production `LOCK_DSN` must use the shared database store; native flock is local only. The lock surrounds the entire transaction through commit/rollback. Existing `Transaction.runWriting` provides SQLite's initial write reservation; SQLite still has one database writer.

Binding decision #773/22884: no `FOR UPDATE` or platform upsert. The already-locked transaction inserts a missing key with revision0 and finishes with a query-builder compare-and-set on that revision. A lost revision/competing creation rolls back all consumer and structural writes and raises409 `version_conflict`. This also protects against an expired lease. A busy/unavailable lock raises retryable503. No business operation is silently retried. The adapter catches database conflicts after transaction rollback.

## Inspection and repair

```sh
php backend/bin/console tree:check                 # all keys, read-only
php backend/bin/console tree:check blog:categories
php backend/bin/console tree:rebuild blog:categories
```

Check reports invalid parents/cycles and mismatching depth/order/intervals, with nonzero exit. Rebuild uses **parent IDs and sibling order**, under the same lock/revision transaction; it repairs positions deterministically. Missing parents or cycles fail without guessing, reparenting or deleting data. Diagnostics contain structural identifiers only. Repair requires normal CLI/database operator access; no HTTP repair route is provided.

SQLite, MariaDB and PostgreSQL use equivalent schema-editor migrations. The shared integration suite checks mapping parity, one-query traversal, deterministic randomized operations against an independent adjacency model, transaction/CAS rollback and repair. No new dependency or public projection is introduced.
