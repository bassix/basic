<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\InvitedPerson;
use App\Core\Customers\Application\Person\OwnProfileView;
use App\Core\Customers\Application\Person\PersonId;
use App\Core\Identity\Application\Area\AccountMails;
use App\Core\Identity\Application\Area\InvitationLinks;
use App\Core\Shared\Application\AntiSpam\BudgetCheck;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\CustomerRegistrationMode;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Psr\Log\LoggerInterface;

/**
 * Staff invite somebody to an account (plan 31, 6.3 and 8.2; R-31-44, R-31-49, R-31-73): a new customer with its person, a
 * person without an account, or once more somebody who has not accepted yet. Account, link and mail are one transaction, so
 * nobody has an account without a link on its way. A full mail queue refuses the whole step, and the link from before
 * stays valid.
 *
 * What staff typed stays hidden from the person unless the first invitation says `share`, also in the greeting of the
 * mail. A resend shares nothing. Mode `off` refuses all three (section 9).
 *
 * Locks: the address for a new customer, the customer for one that exists, then the fence of the mail queue. The link
 * leads to the page of today, which keeps its address when the switch points it at this area (#2515).
 */
final readonly class InviteCustomer
{
    public function __construct(
        private InvitedPerson $people,
        private CustomerAccounts $accounts,
        private InvitationLinks $links,
        private AccountMails $mails,
        private InvitationMail $mail,
        private StaffMailPause $pause,
        private RegistrationLocks $locks,
        private CustomerRegistrationMode $mode,
        private Clock $clock,
        private LoggerInterface $securityLogger,
    ) {
    }

    /**
     * A customer nobody has entered yet: customer, person, account and invitation at once.
     *
     * @param array<array-key, mixed> $body the fields of a new customer with its `mainPerson`, and `share`
     *
     * @return array{id: string, version: int}
     *
     * @throws Rejected 422 for the fields, 409 `customer_exists` or `registration_closed`, 429 for a full mail queue
     */
    public function create(string $actor, array $body): array
    {
        $share = $this->share($body);
        unset($body['share']);
        $values = $this->people->input($body);

        $email = $values['mainPerson'][InvitedPerson::ADDRESS];

        return StaffAccountChange::logged($this->securityLogger, 'customer_invited', $actor, null, null, fn (): array => $this->locks->address($email, function () use ($email, $values, $share): array {
            $this->requireInvitations();
            $refusal = $this->people->refusal($email);

            if ($refusal instanceof Rejected) {
                throw $refusal;
            }

            return $this->invited(fn (): array => $this->people->add($values, $share), null);
        }));
    }

    /**
     * The first invitation of a person who has no account.
     *
     * @param array<array-key, mixed> $body `version` and `share`
     *
     * @return array{id: string, version: int}
     *
     * @throws Rejected      422 for the body, 409 `state_conflict`, `version_conflict` or `registration_closed`, 429
     * @throws UnknownHolder
     */
    public function invite(string $actor, CustomerId $customer, PersonId $person, array $body): array
    {
        $share = $this->share($body);
        unset($body['share']);
        $version = StaffAccountChange::version($body);

        return StaffAccountChange::logged($this->securityLogger, 'customer_invited', $actor, $customer, $person, fn (): array => $this->locks->customer($customer, function () use ($customer, $person, $version, $share): array {
            $holder = StaffAccountChange::live($this->accounts->holder($person), $customer, $version);

            if (null !== $holder->accountId) {
                throw new Rejected(Rejection::StateConflict, violations: [['field' => InvitedPerson::ADDRESS, 'code' => 'has_account']]);
            }

            if ('' === $holder->email) {
                throw new Rejected(Rejection::Validation, violations: [['field' => InvitedPerson::ADDRESS, 'code' => 'required']]);
            }
            $this->requireInvitations();

            return $this->invited(fn (): ?array => $this->people->invite($person, $version, $share), $person);
        }));
    }

    /**
     * A new link for somebody who has not accepted yet; the older one is dead from here on (R-31-49). Refused within 15
     * minutes of the last invitation, with the time that is left, unless its mail reached nobody or its link has ended.
     *
     * @param array<array-key, mixed> $body `version`
     *
     * @return array{id: string, version: int}
     *
     * @throws Rejected      as above
     * @throws UnknownHolder
     */
    public function resend(string $actor, CustomerId $customer, PersonId $person, array $body): array
    {
        $version = StaffAccountChange::version($body);

        return StaffAccountChange::logged($this->securityLogger, 'customer_invitation_resent', $actor, $customer, $person, fn (): array => $this->locks->customer($customer, function () use ($customer, $person, $version): array {
            $holder = StaffAccountChange::live($this->accounts->holder($person), $customer, $version);
            $accountId = $holder->accountId;

            if (AccountState::Invited !== $holder->state || null === $accountId) {
                throw new Rejected(Rejection::StateConflict);
            }
            $this->requireInvitations();

            if (1 !== \count($this->accounts->holdersOf($customer) ?? [])) {
                throw new Rejected(Rejection::StateConflict);
            }
            $this->pause->beforeInvitation($accountId);
            $now = $this->clock->now();
            $this->settled(function () use ($holder, $accountId, $version, $now): void {
                if (!$this->accounts->raiseRevision($holder->customerId, $version) || !$this->accounts->invitedAgain($accountId, $holder->securityVersion, $now)) {
                    throw new AccountMoved();
                }
                $this->send($accountId, $holder->securityVersion, $holder->email, $holder->displayName, $holder->locale, $now);
            }, $person);

            return ['id' => $customer->value, 'version' => $version + 1];
        }));
    }

    /**
     * @param \Closure(): (array{OwnProfileView, int}|null) $write the person as they see themselves and the revision, after the write
     *
     * @return array{id: string, version: int}
     */
    private function invited(\Closure $write, ?PersonId $person): array
    {
        $now = $this->clock->now();

        return $this->settled(function () use ($write, $now): array {
            [$view, $revision] = $write() ?? throw new AccountMoved();
            $accountId = $this->accounts->invite($view->personId, $now) ?? throw new AccountMoved();
            $this->send($accountId, 1, $view->email, $view->name(), $view->locale, $now);

            return ['id' => $view->customerId->value, 'version' => $revision];
        }, $person);
    }

    /** Link and mail, inside the transaction. The refusal of a full queue takes all of it back. */
    private function send(string $accountId, int $securityVersion, string $email, ?string $name, string $locale, \DateTimeImmutable $now): void
    {
        $link = $this->links->issue($now);
        $mail = $this->mail->of($link, $accountId, $email, $name, $locale);

        if (!$this->mails->fits($mail)) {
            throw new Rejected(Rejection::RateLimited, BudgetCheck::RETRY_AFTER);
        }
        $this->links->store($link, $accountId, $securityVersion, $now);
        $this->mails->dispatch($mail);
    }

    private function requireInvitations(): void
    {
        if ('off' === $this->mode->current()) {
            throw new Rejected(Rejection::RegistrationClosed);
        }
    }

    /** @param array<array-key, mixed> $body */
    private function share(array $body): bool
    {
        $share = $body['share'] ?? false;

        return \is_bool($share) ? $share : throw new Rejected(Rejection::Validation, violations: [['field' => 'share', 'code' => 'invalid']]);
    }

    /**
     * One transaction for the change and its mail; a lost compare and set takes all of it back.
     *
     * @template T
     *
     * @param \Closure(): T $write
     *
     * @return T
     */
    private function settled(\Closure $write, ?PersonId $person): mixed
    {
        try {
            return $this->mails->within($write);
        } catch (AccountMoved $moved) {
            throw new Rejected(Rejection::VersionConflict, previous: $moved, members: $person instanceof PersonId ? ['currentVersion' => $this->accounts->holder($person)?->revision] : []);
        }
    }
}
