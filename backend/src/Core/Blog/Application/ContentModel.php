<?php

declare(strict_types=1);

namespace App\Core\Blog\Application;

use App\Core\Content\Application\Blocks\BlockVisibility;

/**
 * Which model the public site renders from (R-32-72). `markdown`: the old columns are authoritative, state rows and
 * blocks that `app:content:upgrade` created stay invisible. `blocks`: blocks and language states are authoritative. A
 * fresh installation is on `blocks`; an installation that already had pages is pinned to `markdown` by the migration
 * until the operator commits the upgrade. Even then only the rows the upgrade staged are held back; blocks and states
 * that exist without it render exactly as before.
 */
interface ContentModel extends BlockVisibility
{
    public const string MARKDOWN = 'markdown';
    public const string BLOCKS = 'blocks';

    public function isBlocks(): bool;

    /** Switches the model; the caller owns the transaction. */
    public function switchTo(string $model): void;

    /** True while the content's staged blocks are not public yet: only what `app:content:upgrade` staged and has not committed, never blocks that exist without it. */
    public function hidesBlocks(string $contentId): bool;

    /** The same for the staged language states. */
    public function hidesStates(string $contentId): bool;

    /** @return list<string> contents whose staged states are hidden */
    public function stagedStates(): array;

    /** Forgets what was read, after the upgrade changed the ledger. */
    public function reset(): void;
}
