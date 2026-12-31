<?php

declare(strict_types=1);

namespace App\Core\Identity\Application\Area;

use App\Core\Identity\Application\LinkRedemptionBudget;
use App\Core\Identity\Application\LinkTokens;
use App\Core\Identity\Domain\LinkPurpose;
use App\Core\Shared\Application\Rejected;
use Symfony\Component\Uid\Uuid;

/**
 * The invitation links of an area with its own accounts (plan 31, sections 7 and 11; R-31-35 to R-31-38), published for
 * the customer area: Identity's token helper, link table and windows, bound to the entry of the area. The area decides
 * about its account; this class decides about the link.
 */
final readonly class InvitationLinks
{
    public function __construct(
        private AreaLinks $links,
        private LinkTokens $tokens,
        private LinkRedemptionBudget $redemptions,
        private LinkRedemptionBudget $checks,
        private string $entry,
    ) {
    }

    /** @throws Rejected 429 or 503 of the check window of the client */
    public function admitCheck(string $client): void
    {
        $this->checks->admit(LinkPurpose::Invite, $client, $this->entry);
    }

    /** @throws Rejected 429 or 503 of the redemption window of the client */
    public function admitRedemption(string $client): void
    {
        $this->redemptions->admit(LinkPurpose::Invite, $client, $this->entry);
    }

    /** A new link of 48 hours. */
    public function issue(\DateTimeImmutable $now): IssuedLink
    {
        $token = $this->tokens->issue(LinkPurpose::Invite, $now);

        return new IssuedLink(Uuid::v7()->toRfc4122(), $token->raw, $token->hash, $token->expiresAt);
    }

    /** Stores the link for the account and revokes the one of an earlier invitation. Inside the caller's transaction. */
    public function store(IssuedLink $link, string $accountId, int $securityVersion, \DateTimeImmutable $now): void
    {
        $this->links->replace($link->id, $accountId, LinkPurpose::Invite, null, $link->hash, $securityVersion, $link->expiresAt, $now);
    }

    /** Ends the open invitation links of the account, in one statement. Inside the caller's transaction. */
    public function end(string $accountId, \DateTimeImmutable $now): void
    {
        $this->links->revoke($accountId, LinkPurpose::Invite, $now);
    }

    /**
     * The newest invitation of each account, open or not; its id is the record id of its mail.
     *
     * @param list<string> $accountIds
     *
     * @return array<string, AreaLink> by account
     */
    public function newestOf(array $accountIds): array
    {
        return $this->links->newest(LinkPurpose::Invite, $accountIds);
    }

    /** The live link of a submitted token; null for everything else. Reads only. */
    public function find(#[\SensitiveParameter] mixed $token, \DateTimeImmutable $now): ?AreaLink
    {
        $hash = $this->tokens->hashOf(LinkPurpose::Invite, $token);
        $link = null === $hash ? null : $this->links->byHash(LinkPurpose::Invite, $hash);

        return $link instanceof AreaLink && $this->usable($link, $now) ? $link : null;
    }

    /** The record a waiting mail of this area carries, usable or not; null for the link of a staff account. Reads only. */
    public function byRecord(string $id): ?AreaLink
    {
        return $this->links->byId($id);
    }

    /** Whether the row is an invitation that is unused, not replaced and not expired. The account is the area's check. */
    public function usable(AreaLink $link, \DateTimeImmutable $now): bool
    {
        return $link->alive(LinkPurpose::Invite, $now);
    }

    /** Uses the link once; false when it was used or replaced in the meantime. */
    public function consume(AreaLink $link, \DateTimeImmutable $now): bool
    {
        return $this->links->consume($link->id, $now);
    }
}
