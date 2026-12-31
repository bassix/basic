<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Customers\Application\Person\ConfirmedMailbox;
use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Identity\Application\Area\AreaErasures;
use App\Core\Identity\Application\Area\NewPasswords;
use App\Core\Identity\Application\Area\RegistrationLinks;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use Psr\Log\LoggerInterface;

/**
 * Check and redemption of the link of a registration (plan 31, R-31-37, R-31-38, R-31-50 to R-31-52, R-31-98).
 *
 * The check reads and uses nothing up. The redemption looks at the link, then at the password, and hashes it before any
 * lock. Under the locks of the address, the registration and the customer everything about the link is read again: the
 * mode is open, the registration is pending with the same generation and an unexpired link, no account exists for the
 * address (an open invitation always is one, in the state `invited`), the customer of its person is not in the trash, and
 * that person is the only one of the customer (R-31-125). Then one transaction creates a private customer with its person
 * or proves the person staff added, creates the active account, deletes the registration with its mails and notes its id
 * in the erasure ledger, so that a restore does not bring it back.
 *
 * Who proves the mailbox decides the name and the language: anybody can have typed the ones of the registration.
 *
 * Every refusal of the link is the same 410 and changes nothing. Nobody is signed in by a link. A ledger that cannot be
 * written in time is a 503: nothing changed either, and the link can be used again.
 */
final readonly class ConfirmCustomerRegistration
{
    /**
     * Seconds the ledger may wait for the lease of the mail volume, which a backup and each delivery hold. The write
     * transaction is open meanwhile, so on SQLite nobody else writes. After them the answer is 503 and nothing changed.
     */
    private const int LEDGER_WAIT = 3;

    public function __construct(
        private Registrations $registrations,
        private CustomerAccounts $accounts,
        private ConfirmedMailbox $mailbox,
        private RegistrationLinkRule $rule,
        private RegistrationLinks $links,
        private RegistrationLocks $locks,
        private NewPasswords $passwords,
        private PasswordHasher $hasher,
        private AreaErasures $erasures,
        private Transaction $transaction,
        private Clock $clock,
        private LoggerInterface $securityLogger,
    ) {
    }

    /**
     * @param array<array-key, mixed> $details `firstName`, `lastName` and `locale` as the holder of the mailbox gives them;
     *                                         one that is left out stays as the registration has it
     *
     * @throws Rejected 410 `link_invalid`, 422 for the details or the password, 429 or 503
     */
    public function __invoke(string $client, #[\SensitiveParameter] mixed $token, #[\SensitiveParameter] mixed $password, array $details = []): void
    {
        $this->links->admitRedemption($client);
        [$found] = $this->live($token);
        $details = $this->mailbox->details($found->email, $details, $found->details());
        $hash = $this->hasher->hash(($this->passwords)('password', $password));

        $accountId = $this->locks->address($found->email, fn (): string => $this->locks->registration($found->id, function () use ($found, $token, $hash, $details): string {
            $customer = $this->accounts->standingOf($found->email)?->customerId;

            return $this->locks->customer($customer, fn (): string => $this->redeem($found, $customer, $token, $hash, $details));
        }));
        $this->securityLogger->info('Customer registration confirmed.', ['event' => 'customer_registration_confirmed', 'result' => 'success', 'registrationId' => $found->id, 'accountId' => $accountId]);
    }

    /**
     * What the registration says about the person, for whoever holds a link that works: they correct it when they confirm.
     *
     * @return array{firstName: ?string, lastName: ?string, locale: string}
     *
     * @throws Rejected 410 `link_invalid`, 429 or 503 of the check window
     */
    public function check(string $client, #[\SensitiveParameter] mixed $token): array
    {
        $this->links->admitCheck($client);

        return $this->live($token)[0]->details();
    }

    /**
     * Under the three locks: nothing that was read before them counts any more.
     *
     * @param array{firstName: ?string, lastName: ?string, locale: string} $details
     */
    private function redeem(Registration $found, ?CustomerId $customer, #[\SensitiveParameter] mixed $token, #[\SensitiveParameter] string $passwordHash, array $details): string
    {
        [$current, $standing] = $this->live($token);

        if ($current->id !== $found->id || $current->generation !== $found->generation || $standing?->customerId->value !== $customer?->value) {
            throw $this->refused('changed', $found->id);
        }

        try {
            return $this->transaction->runWriting(function () use ($current, $passwordHash, $details): string {
                $person = $this->mailbox->confirm($current->email, $details['firstName'], $details['lastName'], $details['locale']) ?? throw new RegistrationMoved();
                $account = $this->accounts->open($person, $passwordHash, $this->clock->now()) ?? throw new RegistrationMoved();
                $this->registrations->remove($current);
                $this->erasures->forgetMails($current->id, filesNow: false);
                // Last, because the ledger is a file and stays when the transaction does not.
                $this->erasures->record($current->id, self::LEDGER_WAIT);

                return $account;
            });
        } catch (RegistrationMoved) {
            // A compare and set or a unique index refused a write in spite of the locks. The transaction is gone,
            // nothing changed and the link can be used again.
            throw $this->refused('conflict', $found->id);
        }
    }

    /**
     * The registration of a token that could be redeemed at this moment, with what is known of the address.
     *
     * @return array{Registration, ?AddressStanding}
     */
    private function live(#[\SensitiveParameter] mixed $token): array
    {
        $hash = $this->links->hashOf($token);
        $registration = null === $hash ? null : $this->registrations->byTokenHash($hash);

        if (!$registration instanceof Registration) {
            throw $this->refused('unknown', null);
        }
        [$reason, $standing] = $this->rule->judge($registration);

        return null === $reason ? [$registration, $standing] : throw $this->refused($reason, $registration->id);
    }

    private function refused(string $reason, ?string $registrationId): Rejected
    {
        $this->securityLogger->info('Customer registration link refused.', ['event' => 'customer_registration_confirmed', 'result' => 'failure', 'reason' => $reason, 'registrationId' => $registrationId ?? 'unknown']);

        return new Rejected(Rejection::LinkInvalid);
    }
}
