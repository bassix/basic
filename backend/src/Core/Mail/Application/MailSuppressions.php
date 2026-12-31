<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Mail\Domain\MailSuppression;

interface MailSuppressions extends MailSuppressionLookup
{
    public function add(MailSuppression $suppression): void;

    /** @return list<array{id:string,address:?string,reason:string,statusCode:string,createdAt:string}> active entries, newest first; `createdAt` is ISO 8601 */
    public function active(int $limit, int $offset = 0): array;

    /** @return array<string, string> id => address of every block that still names one, lifted ones too */
    public function named(): array;

    /** Takes the address out of its lifted entries. They say who lifted a block and when, and go on saying it. */
    public function unlinkLifted(string $address): void;

    public function countActive(): int;

    /** Atomically lifts an active entry, clearing an erased address key while keeping actor/id audit; false when absent or already lifted. */
    public function lift(string $id, string $actor, \DateTimeImmutable $at): bool;
}
