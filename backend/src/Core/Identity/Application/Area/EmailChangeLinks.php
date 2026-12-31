<?php

declare(strict_types=1);

namespace App\Core\Identity\Application\Area;

use App\Core\Identity\Application\LinkRedemptionBudget;
use App\Core\Identity\Application\LinkTokens;
use App\Core\Identity\Application\RegistrationBudgets;
use App\Core\Identity\Domain\LinkPurpose;
use App\Core\Shared\Application\Rejected;
use Symfony\Component\Uid\Uuid;

/**
 * The e-mail change links of an area with its own accounts (plan 31, section 11; R-31-35 to R-31-38), published for
 * the customer area: Identity's token helper, link table and windows, bound to the entry of the area. The area
 * decides about its account; this class decides about the link.
 */
final readonly class EmailChangeLinks
{
    public function __construct(
        private AreaLinks $links,
        private LinkTokens $tokens,
        private LinkRedemptionBudget $requests,
        private LinkRedemptionBudget $redemptions,
        private LinkRedemptionBudget $checks,
        private RegistrationBudgets $cooldown,
        private string $entry,
    ) {
    }

    /** @throws Rejected 429 after three requests an hour of the account, 503 without the limiter store */
    public function admitRequest(string $accountId): void
    {
        $this->requests->admit(LinkPurpose::EmailChange, $accountId, $this->entry);
    }

    /**
     * The silent mail window of the target address: false means the request is stored and no mail goes out. It is
     * the window of a change of address, shared with the staff area and apart from the one of a registration, so a
     * change and a registration for the same address never keep each other's mail back (issue 2832).
     */
    public function mailAllowed(string $email): bool
    {
        return $this->cooldown->changeMail($email);
    }

    /** The silent day window of the notice to the holder of a taken address: false means no notice today. */
    public function noticeAllowed(string $email): bool
    {
        return $this->cooldown->holderNotice($email);
    }

    /** @throws Rejected 429 or 503 of the check window of the client */
    public function admitCheck(string $client): void
    {
        $this->checks->admit(LinkPurpose::EmailChange, $client, $this->entry);
    }

    /** @throws Rejected 429 or 503 of the redemption window of the client */
    public function admitRedemption(string $client): void
    {
        $this->redemptions->admit(LinkPurpose::EmailChange, $client, $this->entry);
    }

    public function issue(\DateTimeImmutable $now): IssuedLink
    {
        $token = $this->tokens->issue(LinkPurpose::EmailChange, $now);

        return new IssuedLink(Uuid::v7()->toRfc4122(), $token->raw, $token->hash, $token->expiresAt);
    }

    /**
     * Stores the request of the account for this address and revokes the record of the request before. With `$sent`
     * the row is the link that goes out: it holds the target and the hash of the token. Without it the row is the
     * neutral record of a request that sent no link: no target, and in the place of the hash the mark of the address,
     * which no token matches, so it can never be redeemed. Inside the caller's transaction.
     */
    public function store(IssuedLink $link, string $accountId, string $email, bool $sent, int $securityVersion, \DateTimeImmutable $now): void
    {
        $hash = $sent ? $link->hash : $this->tokens->mark(LinkPurpose::EmailChange, $link->id, $email);
        $this->links->replace($link->id, $accountId, LinkPurpose::EmailChange, $sent ? $email : null, $hash, $securityVersion, $link->expiresAt, $now);
    }

    /**
     * Whether the standing request of the account, made at this security version, is for this address: the target of
     * a link that went out, or the mark of a record that sent none. Both kinds do the same work here.
     */
    public function standsFor(string $accountId, int $securityVersion, string $email, \DateTimeImmutable $now): bool
    {
        $standing = $this->links->standing($accountId, LinkPurpose::EmailChange, $securityVersion, $now);

        if (!$standing instanceof AreaLink) {
            return false;
        }
        $marked = hash_equals($standing->tokenHash, $this->tokens->mark(LinkPurpose::EmailChange, $standing->id, $email));

        return null === $standing->newEmail ? $marked : $standing->newEmail === $email;
    }

    /** The live link of a submitted token, with its target; null for everything else. Reads only. */
    public function find(#[\SensitiveParameter] mixed $token, \DateTimeImmutable $now): ?AreaLink
    {
        $hash = $this->tokens->hashOf(LinkPurpose::EmailChange, $token);
        $link = null === $hash ? null : $this->links->byHash(LinkPurpose::EmailChange, $hash);

        return $link instanceof AreaLink && $this->usable($link, $now) ? $link : null;
    }

    /**
     * The record a waiting mail of this area carries, by its id, usable or not; null when the id is no record of this
     * area, for example the link of a staff account. Reads only.
     */
    public function byRecord(string $id): ?AreaLink
    {
        return $this->links->byId($id);
    }

    /** Whether the row is a link for a new address that is unused, not replaced and not expired. The account is the area's check. */
    public function usable(AreaLink $link, \DateTimeImmutable $now): bool
    {
        return $link->alive(LinkPurpose::EmailChange, $now);
    }

    /** Uses the link once; false when it was used or replaced in the meantime. */
    public function consume(AreaLink $link, \DateTimeImmutable $now): bool
    {
        return $this->links->consume($link->id, $now);
    }

    /**
     * Whether the account has asked for a new address at this security version and the request still stands. It says
     * that the customer asked, never that a link exists: a request for a free address, for one another customer holds
     * and for one whose mail window was spent all give the same answer, from the request until it is confirmed,
     * replaced or 48 hours old (R-31-05).
     */
    public function pending(string $accountId, int $securityVersion, \DateTimeImmutable $now): bool
    {
        return $this->links->standing($accountId, LinkPurpose::EmailChange, $securityVersion, $now) instanceof AreaLink;
    }
}
