<?php

declare(strict_types=1);

namespace App\Core\Media\Application;

interface ReleaseInventory
{
    /** @param array<string, string> $external Exact asset IDs with operator-supplied reasons
     * @return array<string, mixed> */
    public function report(\DateTimeImmutable $time, array $external = []): array;

    /** @param array<string, mixed> $report
     * @param list<string> $approved exact selected candidate IDs
     *
     * @return array{released: int, unchanged: int} */
    public function apply(array $report, string $digest, array $approved, string $actor, string $approval): array;
}
