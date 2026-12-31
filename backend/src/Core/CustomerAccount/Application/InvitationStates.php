<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Customers\Application\Person\InvitationDeliveries;
use App\Core\Identity\Application\Area\AccountMails;
use App\Core\Identity\Application\Area\AreaLink;
use App\Core\Identity\Application\Area\InvitationLinks;

/**
 * The newest invitation of an account and what became of its mail, as for the accounts of today: the mail is found by the
 * id of the link. An invitation whose link staff or a deactivation ended is `cancelled`, also when its mail had gone out.
 */
final readonly class InvitationStates implements InvitationDeliveries
{
    private const string FAILED = 'failed';

    private const string CANCELLED = 'cancelled';

    public function __construct(private InvitationLinks $links, private AccountMails $mails)
    {
    }

    public function of(array $accountIds): array
    {
        $links = $this->links->newestOf($accountIds);
        $mails = $this->mails->deliveriesOf(InvitationMail::OCCASION, array_column($links, 'id'));
        $states = [];

        foreach ($links as $accountId => $link) {
            $state = $link->open ? $mails[$link->id] ?? null : self::CANCELLED;

            if (null !== $state) {
                $states[$accountId] = $state;
            }
        }

        return $states;
    }

    /** When the account got the invitation it can still use; null when it has none, or when the mail reached nobody. */
    public function lastSent(string $accountId): ?\DateTimeImmutable
    {
        $link = $this->links->newestOf([$accountId])[$accountId] ?? null;

        if (!$link instanceof AreaLink || !$link->open) {
            return null;
        }
        $state = $this->mails->deliveriesOf(InvitationMail::OCCASION, [$link->id])[$link->id] ?? null;

        return \in_array($state, [self::FAILED, self::CANCELLED], true) ? null : $link->createdAt;
    }
}
