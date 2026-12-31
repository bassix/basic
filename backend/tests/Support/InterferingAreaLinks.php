<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Identity\Application\Area\AreaLink;
use App\Core\Identity\Application\Area\AreaLinks;
use App\Core\Identity\Domain\LinkPurpose;

/** The link store of the customer area with something that happens in the middle of a step: right after every link was ended. */
final class InterferingAreaLinks implements AreaLinks
{
    /** @var (\Closure(): void)|null */
    public ?\Closure $afterRevokeAll = null;

    public function __construct(private readonly AreaLinks $inner)
    {
    }

    public function replace(string $id, string $accountId, LinkPurpose $purpose, ?string $newEmail, string $tokenHash, int $securityVersion, \DateTimeImmutable $expiresAt, \DateTimeImmutable $now): void
    {
        $this->inner->replace($id, $accountId, $purpose, $newEmail, $tokenHash, $securityVersion, $expiresAt, $now);
    }

    public function byHash(LinkPurpose $purpose, string $tokenHash): ?AreaLink
    {
        return $this->inner->byHash($purpose, $tokenHash);
    }

    public function byId(string $id): ?AreaLink
    {
        return $this->inner->byId($id);
    }

    public function consume(string $id, \DateTimeImmutable $now): bool
    {
        return $this->inner->consume($id, $now);
    }

    public function revoke(string $accountId, LinkPurpose $purpose, \DateTimeImmutable $now): void
    {
        $this->inner->revoke($accountId, $purpose, $now);
    }

    public function newest(LinkPurpose $purpose, array $accountIds): array
    {
        return $this->inner->newest($purpose, $accountIds);
    }

    public function revokeAll(string $accountId, \DateTimeImmutable $now): void
    {
        $this->inner->revokeAll($accountId, $now);
        ($this->afterRevokeAll ?? static function (): void {})();
    }

    public function erase(string $accountId): void
    {
        $this->inner->erase($accountId);
    }

    public function standing(string $accountId, LinkPurpose $purpose, int $securityVersion, \DateTimeImmutable $now): ?AreaLink
    {
        return $this->inner->standing($accountId, $purpose, $securityVersion, $now);
    }
}
