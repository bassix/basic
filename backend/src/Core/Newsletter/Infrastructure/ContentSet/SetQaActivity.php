<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Infrastructure\ContentSet;

use App\Core\Shared\Application\SetData;

/**
 * The callbacks resolve numbered labels and translations from the immutable QA plan.
 *
 * @phpstan-type Entry array{id: string, key: string, at: \DateTimeImmutable, data: array<string, string>, links: array<string, string>}
 */
final readonly class SetQaActivity implements SetData
{
    /**
     * @param array<string, list<Entry>>                                  $rows
     * @param \Closure(string, int): array<string, string>                $labels
     * @param \Closure(string, int): array<string, array<string, string>> $metadata
     */
    public function __construct(
        public array $rows,
        public \Closure $labels,
        public \Closure $metadata,
    ) {
    }
}
