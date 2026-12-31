<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

/** Reply correlation evidence from an accepted outbound intent, without its content or transport secrets. */
final readonly class AcceptedMailReference
{
    /** @param list<string> $replyAddresses */
    public function __construct(public string $occasion, public string $recordId, public string $address, public string $role, public \DateTimeImmutable $acceptedAt, public array $replyAddresses, public bool $pruned = false)
    {
    }
}
