<?php

declare(strict_types=1);

namespace App\Core\Identity\Application\Area;

use App\Core\Identity\Application\ForgotBudgets;
use App\Core\Identity\Application\LinkRedemptionBudget;
use App\Core\Identity\Application\LinkTokens;
use App\Core\Identity\Application\RequestPasswordReset;
use App\Core\Identity\Domain\LinkPurpose;
use App\Core\Shared\Application\Rejected;

/**
 * The password reset links of an area with its own accounts (plan 31, sections 7 and 11; R-31-35 to R-31-38, L-FORGOT),
 * published for the customer area: Identity's token helper, reset table and windows, bound to the entry of the area.
 * The area decides about its account; this class decides about the link.
 */
final readonly class PasswordResetLinks
{
    public function __construct(
        private AreaResets $resets,
        private LinkTokens $tokens,
        private ForgotBudgets $requests,
        private LinkRedemptionBudget $redemptions,
        private LinkRedemptionBudget $checks,
        private string $entry,
    ) {
    }

    /**
     * Spends the windows of a request, the same for every address and before it is looked up.
     *
     * @return ?int the start of the day window when the free requests of the address are used up and the operator is due
     *              a notice, otherwise null
     *
     * @throws Rejected 429 after ten requests an hour of the client or three of the address, 503 without the store
     */
    public function admitRequest(string $client, string $email): ?int
    {
        return $this->requests->admit($email, $client, $this->entry);
    }

    /** @throws Rejected 429 or 503 of the check window of the client */
    public function admitCheck(string $client): void
    {
        $this->checks->admit(LinkPurpose::Reset, $client, $this->entry);
    }

    /** @throws Rejected 429 or 503 of the redemption window of the client */
    public function admitRedemption(string $client): void
    {
        $this->redemptions->admit(LinkPurpose::Reset, $client, $this->entry);
    }

    /**
     * The silent mail cooldown of the account: true within 15 minutes of its last link, as long as that link is open. One
     * that has ended leaves its holder without a way in, so it holds nobody back; the windows of the request still do.
     */
    public function coolingDown(string $accountId, \DateTimeImmutable $now): bool
    {
        return $this->resets->openSince($accountId, $now->modify('-' . RequestPasswordReset::COOLDOWN . ' seconds'));
    }

    /** Whether a link with this id was stored for the area, in whatever state it is now. */
    public function known(string $id): bool
    {
        return $this->resets->byId($id) instanceof AreaLink;
    }

    /** A new link of 60 minutes under an id of the caller. */
    public function issue(\DateTimeImmutable $now, string $id): IssuedLink
    {
        $token = $this->tokens->issue(LinkPurpose::Reset, $now);

        return new IssuedLink($id, $token->raw, $token->hash, $token->expiresAt);
    }

    /** Stores the link for the account and ends the one of an earlier request. Inside the caller's transaction. */
    public function store(IssuedLink $link, string $accountId, int $securityVersion, \DateTimeImmutable $now): void
    {
        $this->resets->replace($link->id, $accountId, $link->hash, $securityVersion, $link->expiresAt, $now);
    }

    /** The live link of a submitted token; null for everything else. Reads only. */
    public function find(#[\SensitiveParameter] mixed $token, \DateTimeImmutable $now): ?AreaLink
    {
        $hash = $this->tokens->hashOf(LinkPurpose::Reset, $token);
        $link = null === $hash ? null : $this->resets->byHash($hash);

        return $link instanceof AreaLink && $this->usable($link, $now) ? $link : null;
    }

    /** The record a waiting mail of this area carries, usable or not; null for the link of a staff account. Reads only. */
    public function byRecord(string $id): ?AreaLink
    {
        return $this->resets->byId($id);
    }

    /** Whether the row is a reset link that is unused, not replaced and not expired. The account is the area's check. */
    public function usable(AreaLink $link, \DateTimeImmutable $now): bool
    {
        return $link->alive(LinkPurpose::Reset, $now);
    }

    /** Uses the link once; false when it was used or replaced in the meantime. */
    public function consume(AreaLink $link, \DateTimeImmutable $now): bool
    {
        return $this->resets->consume($link->id, $now);
    }
}
