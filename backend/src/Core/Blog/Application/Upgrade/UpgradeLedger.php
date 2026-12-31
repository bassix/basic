<?php

declare(strict_types=1);

namespace App\Core\Blog\Application\Upgrade;

/** What `app:content:upgrade` created per content (`content_upgrade_item`), so a rollback removes exactly that and a re-run can tell a changed content from an unchanged one. */
interface UpgradeLedger
{
    /** Every content row id, kinds `page` and `post`.
     * @return list<string> */
    public function contentIds(): array;

    /** `blocksDigest` and `statesDigest` fingerprint the rows right after staging; a different digest later means an editor changed them and they are no longer the command's to delete.
     * @return array<string, array{fingerprint: string, blocks: bool, states: bool, blocksDigest: ?string, statesDigest: ?string}> by content id */
    public function items(): array;
    public function record(string $contentId, string $fingerprint, bool $blocks, bool $states, ?string $blocksDigest, ?string $statesDigest): void;
    public function forget(string $contentId): void;

    /** Drops the unit of work's cached rows between contents, so a long run keeps a flat memory. */
    public function release(): void;
}
