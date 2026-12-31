<?php

declare(strict_types=1);

namespace App\Core\Identity\Application\Area;

use App\Core\Identity\Domain\LinkPurpose;

/**
 * A link of an area whose accounts are not staff accounts, as stored in `invitation` under the entry of that area
 * (plan 31, R-31-35). The row binds the area, the purpose, the account, its security version and, for an e-mail
 * change, the target address. A row without a target is the neutral record of a request that sent no link: in the
 * place of a token hash it holds the mark of the address that was asked for (`LinkTokens::mark`).
 */
final readonly class AreaLink
{
    public function __construct(
        public string $id,
        public string $accountId,
        public string $purpose,
        public ?string $newEmail,
        public int $securityVersion,
        public \DateTimeImmutable $expiresAt,
        public bool $open,
        public string $tokenHash,
        public \DateTimeImmutable $createdAt,
    ) {
    }

    /** Whether the link is of this purpose, unused, not replaced and not expired. The account is the caller's check. */
    public function alive(LinkPurpose $purpose, \DateTimeImmutable $now): bool
    {
        return $this->open && $purpose->value === $this->purpose && $now < $this->expiresAt
            && (LinkPurpose::EmailChange !== $purpose || null !== $this->newEmail);
    }
}
