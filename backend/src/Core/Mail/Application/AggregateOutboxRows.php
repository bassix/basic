<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

/**
 * The campaigns as aggregated outbox rows (R-30-35).
 * inspectRecipients is an optional public capability; callers check method_exists so existing implementations stay valid.
 *
 * @method array<string,mixed>|null inspectRecipients(string $id, array<string,mixed> $query, array{address:bool,subscriber:bool,retry:bool,module:bool} $projection, bool $history = false)
 */
interface AggregateOutboxRows
{
    /**
     * @param array{from: ?\DateTimeImmutable, to: ?\DateTimeImmutable, q: ?string} $filter
     *
     * @return list<array<string, mixed>> matching campaigns; the outbox orders and paginates the combined rows
     */
    public function rows(array $filter): array;
}
