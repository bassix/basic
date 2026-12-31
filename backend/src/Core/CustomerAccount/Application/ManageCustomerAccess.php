<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\PersonId;
use App\Core\Identity\Application\Area\AccountMails;
use App\Core\Identity\Application\Area\LinkRecord;
use App\Core\Shared\Application\AccountRoutes;
use App\Core\Shared\Application\BulkRows;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Application\NotificationRequest;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * Staff shut a customer account and open it again (plan 31, 8.2; R-31-57, R-31-58): the one of the named person, or in
 * bulk every account of the named customers.
 *
 * Deactivation remembers the state it ended (`deactivated_from`), raises the security version, which ends every
 * session, and ends every remembered device and open link, in one transaction. Reactivation gives that state back and
 * nothing else: the customer signs in again, and somebody who never accepted needs a new invitation. The version rises
 * once more, so nothing that was bound to the shut account can live either.
 *
 * On request the customer is told by mail that the account works again; only when it does, so an invited one gets
 * none. Within 15 minutes of the last such mail the request is refused and says so; staff can reactivate without the
 * mail. A full mail queue drops the mail, never the reactivation.
 */
final readonly class ManageCustomerAccess
{
    public const string MAIL = 'account-reactivated';

    public function __construct(
        private CustomerAccounts $accounts,
        private EndCustomerAccess $access,
        private AccountMails $mails,
        private StaffMailPause $pause,
        private RegistrationLocks $locks,
        private FieldSealer $sealer,
        private BulkRows $rows,
        private LoggerInterface $securityLogger,
        #[Autowire(env: 'APP_PUBLIC_BASE_URL')]
        private string $publicBaseUrl,
    ) {
    }

    /**
     * @return array{id: string, version: int}
     *
     * @throws Rejected      409 `state_conflict` without an account that can be shut, 409 `version_conflict`
     * @throws UnknownHolder
     */
    public function deactivate(string $actor, CustomerId $customer, PersonId $person, int $version): array
    {
        return $this->changed('deactivate', $actor, $customer, $person, $version);
    }

    /**
     * @return array{id: string, version: int}
     *
     * @throws Rejected      as above, 429 with `notify` within 15 minutes of the last notice
     * @throws UnknownHolder
     */
    public function reactivate(string $actor, CustomerId $customer, PersonId $person, int $version, bool $notify = false): array
    {
        return $this->changed('reactivate', $actor, $customer, $person, $version, $notify);
    }

    /**
     * One result per customer in request order; the action means every account of the customer (R-31-138), all of them or
     * none. A customer without an account, one in the trash and one whose accounts are in the target state already are
     * `skipped`: there is nothing to do for them. So is one with somebody who was told of a reactivation less than 15
     * minutes ago, with the seconds that are left.
     *
     * @param 'deactivate'|'reactivate' $action
     * @param array<array-key, mixed>   $body
     *
     * @return list<array{id: string, status: 'ok'|'skipped'|'failed', code?: string, retryAfter?: int}>
     *
     * @throws Rejected 422 for the envelope
     */
    public function bulk(string $actor, string $action, array $body): array
    {
        $notify = 'reactivate' === $action && self::notify($body);

        return $this->rows->run(BulkRows::of($body), function (string $id, int $version) use ($actor, $action, $notify): ?array {
            $customer = new CustomerId($id);
            $holders = $this->accounts->holdersOf($customer);

            if (null === $holders) {
                return ['status' => 'failed', 'code' => 'not_found'];
            }
            $nothing = $this->nothing($action, $holders);

            if (null !== $nothing) {
                return ['status' => 'skipped', 'code' => $nothing];
            }

            try {
                $this->changed($action, $actor, $customer, null, $version, $notify);
            } catch (UnknownHolder) {
                // Trashed or deleted between the look above and the lock.
                return ['status' => 'failed', 'code' => 'not_found'];
            } catch (Rejected $refusal) {
                return StaffMailPause::refused($refusal) ? ['status' => 'skipped', 'code' => 'notified', 'retryAfter' => $refusal->retryAfter] : throw $refusal;
            }

            return null;
        });
    }

    /**
     * Takes the optional `notify` out of a body.
     *
     * @param array<array-key, mixed> $body
     *
     * @throws Rejected 422
     */
    public static function notify(array &$body): bool
    {
        $notify = $body['notify'] ?? false;
        unset($body['notify']);

        return \is_bool($notify) ? $notify : throw new Rejected(Rejection::Validation, violations: [['field' => 'notify', 'code' => 'invalid']]);
    }

    /**
     * @param 'deactivate'|'reactivate' $action
     * @param ?PersonId                 $person null for every account of the customer
     *
     * @return array{id: string, version: int}
     */
    private function changed(string $action, string $actor, CustomerId $customer, ?PersonId $person, int $version, bool $notify = false): array
    {
        $event = 'deactivate' === $action ? 'customer_deactivated' : 'customer_reactivated';

        return StaffAccountChange::logged($this->securityLogger, $event, $actor, $customer, $person, fn (): array => $this->locks->customer($customer, function () use ($action, $customer, $person, $version, $notify): array {
            $holders = $person instanceof PersonId ? [$this->accounts->holder($person)] : $this->accounts->holdersOf($customer) ?? throw new UnknownHolder();
            $holders = array_map(static fn (?AccountHolder $holder): AccountHolder => StaffAccountChange::live($holder, $customer, $version), $holders);
            $turning = array_values(array_filter($holders, static fn (AccountHolder $holder): bool => self::turns($action, $holder)));

            if ([] === $turning) {
                throw new Rejected(Rejection::StateConflict);
            }
            'deactivate' === $action ? $this->shut($turning) : $this->open($turning, $notify);

            return ['id' => $customer->value, 'version' => $version + 1];
        }));
    }

    /** @param non-empty-list<AccountHolder> $holders */
    private function shut(array $holders): void
    {
        $this->write($holders, function () use ($holders): bool {
            if (!$this->accounts->deactivate($holders)) {
                return false;
            }

            foreach ($holders as $holder) {
                $this->access->endAccount($holder->account());
            }

            return true;
        });
    }

    /** @param non-empty-list<AccountHolder> $holders */
    private function open(array $holders, bool $notify): void
    {
        $mails = [];

        foreach ($holders as $holder) {
            if ($notify && AccountState::Active === $holder->returnsTo) {
                $this->pause->beforeNotice(self::MAIL, $holder->account());
                $mails[] = $this->mail($holder);
            }
        }
        $dropped = false;
        $this->write($holders, function () use ($holders, $mails, &$dropped): bool {
            if (!$this->accounts->reactivate($holders)) {
                return false;
            }

            foreach ($mails as $mail) {
                if ($this->mails->fits($mail)) {
                    $this->mails->dispatch($mail);
                } else {
                    $dropped = true;
                }
            }

            return true;
        });

        if ($dropped) {
            $this->securityLogger->warning('Reactivation notice not queued: the mail queue is full.', ['event' => 'customer_reactivated_notice', 'result' => 'queue_full', 'customerId' => $holders[0]->customerId->value]);
        }
    }

    /**
     * Whether the action changes this account. One in a state this version does not know stays as it is.
     *
     * @param 'deactivate'|'reactivate' $action
     */
    private static function turns(string $action, AccountHolder $holder): bool
    {
        return null !== $holder->accountId && ('deactivate' === $action
            ? \in_array($holder->state, [AccountState::Invited, AccountState::Active], true)
            : AccountState::Deactivated === $holder->state && $holder->returnsTo instanceof AccountState);
    }

    /**
     * Why there is nothing to do for any account of a customer; null when there is.
     *
     * @param 'deactivate'|'reactivate' $action
     * @param list<AccountHolder>       $holders
     *
     * @return 'trash'|'no_account'|'deactivated'|'not_deactivated'|null
     */
    private function nothing(string $action, array $holders): ?string
    {
        $accounts = array_filter($holders, static fn (AccountHolder $holder): bool => null !== $holder->accountId);

        return match (true) {
            array_any($holders, static fn (AccountHolder $holder): bool => $holder->trashed)                                                                                            => 'trash',
            [] === $accounts                                                                                                                                                            => 'no_account',
            'deactivate' === $action && array_all($accounts, static fn (AccountHolder $holder): bool => AccountState::Deactivated === $holder->state)                                   => 'deactivated',
            'reactivate' === $action && array_all($accounts, static fn (AccountHolder $holder): bool => \in_array($holder->state, [AccountState::Invited, AccountState::Active], true)) => 'not_deactivated',
            default                                                                                                                                                                     => null,
        };
    }

    /**
     * One transaction for the change and what goes with it. A lost compare and set is refused after it: a throw inside
     * would close the entity manager for the rows that follow in a bulk request.
     *
     * @param non-empty-list<AccountHolder> $holders
     * @param \Closure(): bool              $change  false when customer or account were not as they were read, and nothing was written
     *
     * @throws Rejected 409 `version_conflict`
     */
    private function write(array $holders, \Closure $change): void
    {
        if (true !== $this->mails->within($change)) {
            throw new Rejected(Rejection::VersionConflict, members: ['currentVersion' => $this->accounts->holder($holders[0]->personId)?->revision]);
        }
    }

    /** Its record names the account and the version this reactivation gives it, so the guard can look at the account again. */
    private function mail(AccountHolder $holder): NotificationRequest
    {
        $link = $this->sealer->seal(rtrim($this->publicBaseUrl, '/') . AccountRoutes::path($holder->locale, 'sign-in'));

        return $this->mails->to($holder->account(), $holder->email, $holder->displayName, $holder->locale, self::MAIL, new LinkRecord($holder->account(), $holder->securityVersion + 1)->mailRecordId(), ['link' => $link]);
    }
}
