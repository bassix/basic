<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Customers\Application\Person\CustomerRecords;
use App\Core\Customers\Application\Person\PersonId;
use App\Core\Customers\Application\Person\SetAccounts;
use App\Core\Identity\Application\Area\InvitationLinks;
use App\Core\Identity\Application\Area\IssuedLink;

/**
 * Accounts, invitations and registrations of a content set (issue 2868), through the stores of the customer area and in
 * the order of the real steps: invited, accepted, signed in, deactivated.
 *
 * Nothing of it can be used. In the place of a password hash stands a value that no password verifies against, and in
 * the place of a token hash a mark that is no hash, so no token leads to it.
 */
final readonly class SetAccountRecords implements SetAccounts
{
    /** No hash of any algorithm: every check of a password against it answers no. */
    private const string NO_PASSWORD = '*';

    /** How long a link of the area lives; here it only says since when the invitation or the registration is too old. */
    private const string LINK_LIFE = '+48 hours';

    public function __construct(
        private CustomerAccounts $accounts,
        private Registrations $registrations,
        private InvitationLinks $invitations,
    ) {
    }

    public function open(PersonId $person, array $account): void
    {
        $at = $account['at'];
        $accepted = $account['acceptedAt'];
        $invitation = $account['invitation'];
        $id = null !== $invitation || $accepted instanceof \DateTimeImmutable
            ? $this->accounts->invite($person, $at)
            : $this->accounts->open($person, self::NO_PASSWORD, $at);

        if (null === $id) {
            throw new \DomainException('The person of the set has an account already.');
        }

        if (null !== $invitation) {
            $this->invitations->store(new IssuedLink($invitation, '', $this->mark($invitation), $at->modify(self::LINK_LIFE)), $id, 1, $at);
        } elseif ($accepted instanceof \DateTimeImmutable) {
            $this->done($this->accounts->activate($id, 1, self::NO_PASSWORD, $accepted));
        }

        if ($account['lastLoginAt'] instanceof \DateTimeImmutable) {
            $stored = $this->accounts->find($id);
            $this->done($stored instanceof CustomerAccount && $this->accounts->signedIn($id, $stored->securityVersion, $account['lastLoginAt']));
        }

        if ('deactivated' !== $account['state']) {
            return;
        }
        $holder = $this->accounts->holder($person);
        $this->done($holder instanceof AccountHolder && $this->accounts->deactivate([$holder]));
        // A deactivation takes the invitation back, as the action of staff does.
        $this->invitations->end($id, $at);
    }

    public function registeredElsewhere(string $email, array $own): bool
    {
        return array_any($this->registrations->ofAddress($email), static fn (Registration $registration): bool => !\in_array($registration->id, $own, true));
    }

    public function keeps(CustomerRecords $records): bool
    {
        return $records instanceof CustomerRegistrationRecords;
    }

    public function register(array $signUp): void
    {
        if ($this->registrations->find($signUp['id']) instanceof Registration) {
            return;
        }
        $at = $signUp['at'];
        $pending = new Registration($signUp['id'], $signUp['address'], $signUp['firstName'], $signUp['lastName'], $signUp['locale'], RegistrationStatus::Pending, 1, $this->mark($signUp['id']), $at->modify(self::LINK_LIFE), $at, $at);
        $this->registrations->store(match ($signUp['state']) {
            'pending' => $pending,
            'expired' => $pending->expired(),
            'trash'   => $pending->trashed(),
        }, null);
    }

    public function unregister(string $id): void
    {
        $registration = $this->registrations->find($id);

        if ($registration instanceof Registration) {
            $this->registrations->remove($registration);
        }
    }

    /** As long as a hash, with a character that no hash has: no token is the way to it. */
    private function mark(string $id): string
    {
        return 'set:' . substr(hash('sha256', $id), 0, 60);
    }

    private function done(bool $written): void
    {
        if (!$written) {
            throw new \DomainException('An account of the set did not take a step of its file.');
        }
    }
}
