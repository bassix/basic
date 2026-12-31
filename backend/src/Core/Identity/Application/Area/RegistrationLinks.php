<?php

declare(strict_types=1);

namespace App\Core\Identity\Application\Area;

use App\Core\Identity\Application\LinkRedemptionBudget;
use App\Core\Identity\Application\LinkTokens;
use App\Core\Identity\Application\RegistrationBudgets;
use App\Core\Identity\Domain\LinkPurpose;
use App\Core\Shared\Application\Rejected;

/**
 * The confirmation links of a self-registration in an area with its own accounts (plan 31, sections 7 and 11, R-31-36
 * to R-31-38), published for the customer area: Identity's token helper and windows. The area stores the hash with its
 * registration and decides about it; this class decides nothing about an address.
 */
final readonly class RegistrationLinks
{
    public const string COOLDOWN = RegistrationBudgets::COOLDOWN;

    public const string SITE_ALLOWANCE = RegistrationBudgets::SITE_ALLOWANCE;

    public function __construct(
        private LinkTokens $tokens,
        private RegistrationBudgets $requests,
        private LinkRedemptionBudget $redemptions,
        private LinkRedemptionBudget $checks,
        private string $entry,
    ) {
    }

    /** @throws Rejected 429 after five requests an hour of the client or three of the address, 503 without the store */
    public function admitRequest(string $client, string $email): void
    {
        $this->requests->admit($client, $email);
    }

    /**
     * The silent mail windows: anything but null means that no mail goes out and the area stores nothing (R-31-95).
     *
     * @return self::COOLDOWN|self::SITE_ALLOWANCE|null
     */
    public function mailRefusal(string $email): ?string
    {
        return $this->requests->mailRefusal($email);
    }

    /** @throws Rejected 429 or 503 of the check window of the client */
    public function admitCheck(string $client): void
    {
        $this->checks->admit(LinkPurpose::Confirm, $client, $this->entry);
    }

    /** @throws Rejected 429 or 503 of the redemption window of the client */
    public function admitRedemption(string $client): void
    {
        $this->redemptions->admit(LinkPurpose::Confirm, $client, $this->entry);
    }

    /** A new link of 48 hours for one generation of a registration. */
    public function issue(LinkRecord $record, \DateTimeImmutable $now): IssuedLink
    {
        $token = $this->tokens->issue(LinkPurpose::Confirm, $now);

        return new IssuedLink($record->mailRecordId(), $token->raw, $token->hash, $token->expiresAt);
    }

    /** The stored form of a submitted token, or null when the input cannot be a token at all. */
    public function hashOf(#[\SensitiveParameter] mixed $token): ?string
    {
        return $this->tokens->hashOf(LinkPurpose::Confirm, $token);
    }
}
