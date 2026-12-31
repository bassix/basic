<?php

declare(strict_types=1);

namespace App\Core\Content\Application;

use App\Core\Content\Domain\Content;

interface ContentStore
{
    /** @param list<string> $addedBlockIds Server generated IDs for new blocks in a section copy. */
    public function save(Content $content, int $expectedVersion, ?string $copyOf = null, array $addedBlockIds = []): void;

    /** Console set import only: update matching identities, create missing records.
     * The caller preflights every page target against the pages it will create.
     * Media must already exist; only page existence is deferred until the set's structure writes. */
    public function saveForSet(Content $content, ?int $expectedVersion = null): void;

    /** N5b's future permanent-delete entry point: owns the outer transaction, accepts only trash,
     * and compacts every remaining page-content order atomically. No HTTP operation exposes it in N2. */
    public function purge(string $contentId, int $expectedVersion): void;
}
