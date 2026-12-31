<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Infrastructure\ContentSet;

use App\Core\Shared\Application\SetData;

/**
 * One historical checkpoint.
 *
 * @phpstan-import-type Entry from SetQaActivity
 */
final readonly class SetQaCampaign implements SetData
{
    /**
     * @param Entry                                $campaign
     * @param list<Entry>                          $recipients
     * @param array<string, array<string, string>> $copy
     */
    public function __construct(
        public array $campaign,
        public array $recipients,
        public array $copy = [],
    ) {
    }
}
