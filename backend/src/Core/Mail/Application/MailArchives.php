<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Mail\Domain\MailArchive;

interface MailArchives
{
    public function get(string $id): ?MailArchive;
    public function claim(string $id, string $worker, \DateTimeImmutable $now, int $timeout): ?MailArchive;
    public function writeIfOwner(MailArchive $archive, string $worker, \DateTimeImmutable $claimedAt): bool;
    public function retry(MailArchive $archive): bool;
    public function backlog(): int;
}
