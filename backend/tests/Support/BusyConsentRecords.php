<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Newsletter\Application\ConsentRecords;
use App\Core\Newsletter\Domain\ConsentRecord;

/** The consent table on which every write ends in the failure it was built with: the last step of a sign-up (#3100). */
final readonly class BusyConsentRecords implements ConsentRecords
{
    public function __construct(private \Throwable $failure)
    {
    }

    public function add(ConsentRecord $record): void
    {
        throw $this->failure;
    }

    public function stage(ConsentRecord $record): void
    {
        throw $this->failure;
    }

    public function of(string $subscriberId): array
    {
        return [];
    }

    public function deleteOf(string $subscriberId): void
    {
        throw $this->failure;
    }
}
