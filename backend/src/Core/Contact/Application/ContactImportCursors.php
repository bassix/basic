<?php

declare(strict_types=1);

namespace App\Core\Contact\Application;

interface ContactImportCursors
{
    public function latest(): ?ContactImportCursor;

    public function get(string $sourceKey): ?ContactImportCursor;

    public function save(ContactImportCursor $cursor): void;

    public function recordFailure(string $key, \DateTimeImmutable $at, bool $history = false): void;

    public function checkpoint(string $key, ?string $marker, \DateTimeImmutable $at, bool $history = false): void;

    /** @return list<string> */
    public function warnings(int $offset, string $sort = 'received', string $direction = 'desc'): array;

    /** @return array{imported:int,unmatched:int,failed:int} */
    public function totals(): array;
}
