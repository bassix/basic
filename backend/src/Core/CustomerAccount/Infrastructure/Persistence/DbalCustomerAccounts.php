<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Infrastructure\Persistence;

use App\Core\CustomerAccount\Application\AccountFacts;
use App\Core\CustomerAccount\Application\AccountHolder;
use App\Core\CustomerAccount\Application\AccountMoved;
use App\Core\CustomerAccount\Application\AccountState;
use App\Core\CustomerAccount\Application\AddressStanding;
use App\Core\CustomerAccount\Application\CustomerAccount;
use App\Core\CustomerAccount\Application\CustomerAccounts;
use App\Core\CustomerAccount\Application\CustomerCredentials;
use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\PersonId;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Exception\UniqueConstraintViolationException;
use Doctrine\DBAL\ParameterType;
use Doctrine\DBAL\Types\Types;
use Symfony\Component\Uid\Uuid;

/** Reads `customer_account` with its person and the customer of that person. `app_user` is never touched here (R-31-10). */
final readonly class DbalCustomerAccounts implements CustomerAccounts
{
    private const string SELECT = 'SELECT a.id, a.person_id, p.customer_id, a.password_hash, a.status, a.security_version, c.status AS customer_status, p.first_name, p.last_name,'
        . ' p.profile_source, p.shared_at, p.email AS address, p.locale'
        . ' FROM customer_account a JOIN customer_person p ON p.id = a.person_id JOIN customer c ON c.id = p.customer_id';

    private const string HOLDER = 'SELECT p.id AS person_id, c.id AS customer_id, c.revision, c.status AS customer_status, p.first_name, p.last_name, p.profile_source, p.shared_at, p.email AS address, p.locale,'
        . ' a.id, a.status, a.password_hash, a.deactivated_from, a.security_version';

    /** The persons of a customer, also of one that has none, with their accounts. */
    private const string PERSONS = ' FROM customer c LEFT JOIN customer_person p ON p.customer_id = c.id LEFT JOIN customer_account a ON a.person_id = p.id';

    public function __construct(private Connection $db)
    {
    }

    public function find(string $accountId): ?CustomerAccount
    {
        $row = $this->db->fetchAssociative(self::SELECT . ' WHERE a.id = ?', [$accountId]);

        return false === $row ? null : $this->account($row);
    }

    public function credentialsOf(string $email): ?CustomerCredentials
    {
        $row = $this->db->fetchAssociative(self::SELECT . ' WHERE p.email = ?', [$email]);

        return false === $row ? null : $this->credentials($row);
    }

    public function standingOf(string $email): ?AddressStanding
    {
        $row = $this->db->fetchAssociative(
            'SELECT p.id, p.customer_id, c.status, c.kind, (SELECT COUNT(*) FROM customer_person o WHERE o.customer_id = p.customer_id) AS persons, a.id AS account_id, a.status AS account_status'
            . ' FROM customer_person p JOIN customer c ON c.id = p.customer_id LEFT JOIN customer_account a ON a.person_id = p.id WHERE p.email = ?',
            [$email],
        );

        if (false === $row) {
            return null;
        }
        $account = $row['account_status'];

        return new AddressStanding(
            new PersonId((string) $row['id']),
            new CustomerId((string) $row['customer_id']),
            'active' !== $row['status'],
            1 === (int) $row['persons'],
            \is_string($row['account_id']) ? $row['account_id'] : null,
            // An account in a state this version does not know is shut: nobody registers beside it or gets an invitation.
            null === $account || \in_array($account, ['invited', 'active'], true) ? $account : 'deactivated',
            'person' === $row['kind'],
        );
    }

    public function open(PersonId $person, #[\SensitiveParameter] string $passwordHash, \DateTimeImmutable $at): ?string
    {
        try {
            return $this->insert($person, $passwordHash, $at);
        } catch (UniqueConstraintViolationException) {
            return null;
        }
    }

    public function holder(PersonId $person): ?AccountHolder
    {
        return $this->held(self::HOLDER . self::PERSONS . ' WHERE p.id = ?', $person->value)[0] ?? null;
    }

    public function holdersOf(CustomerId $customer): ?array
    {
        $rows = $this->held(self::HOLDER . self::PERSONS . ' WHERE c.id = ? ORDER BY p.created_at, p.id', $customer->value);

        // A company without a person is one row without a person.
        return [] === $rows ? null : array_values(array_filter($rows));
    }

    public function holderOfAccount(string $accountId): ?AccountHolder
    {
        return $this->held(self::HOLDER . self::PERSONS . ' WHERE a.id = ?', $accountId)[0] ?? null;
    }

    public function raiseRevision(CustomerId $customer, int $revision): bool
    {
        return 1 === $this->db->executeStatement(
            "UPDATE customer SET revision = revision + 1 WHERE id = ? AND revision = ? AND status = 'active'",
            [$customer->value, $revision],
            [ParameterType::STRING, ParameterType::INTEGER],
        );
    }

    public function invite(PersonId $person, \DateTimeImmutable $at): ?string
    {
        $id = Uuid::v7()->toRfc4122();

        try {
            $this->db->insert('customer_account', [
                'id'               => $id,
                'person_id'        => $person->value,
                'status'           => AccountState::Invited->value,
                'security_version' => 1,
                'version'          => 1,
                'invited_at'       => $at,
                'created_at'       => $at,
            ], ['invited_at' => Types::DATETIME_IMMUTABLE, 'created_at' => Types::DATETIME_IMMUTABLE]);
        } catch (UniqueConstraintViolationException) {
            return null;
        }

        return $id;
    }

    public function invitedVersion(string $accountId): ?int
    {
        $version = $this->db->fetchOne(
            'SELECT a.security_version FROM customer_account a JOIN customer_person p ON p.id = a.person_id JOIN customer c ON c.id = p.customer_id'
            . " WHERE a.id = ? AND a.status = 'invited' AND c.status = 'active' AND c.kind = 'person' AND NOT EXISTS (SELECT 1 FROM customer_person o WHERE o.customer_id = c.id AND o.id <> p.id)",
            [$accountId],
        );

        return false === $version ? null : (int) $version;
    }

    public function invitedAgain(string $accountId, int $securityVersion, \DateTimeImmutable $at): bool
    {
        return 1 === $this->db->executeStatement(
            "UPDATE customer_account SET invited_at = ?, version = version + 1 WHERE id = ? AND security_version = ? AND status = 'invited'",
            [$at, $accountId, $securityVersion],
            [Types::DATETIME_IMMUTABLE, ParameterType::STRING, ParameterType::INTEGER],
        );
    }

    public function activate(string $accountId, int $securityVersion, #[\SensitiveParameter] string $passwordHash, \DateTimeImmutable $at): bool
    {
        return 1 === $this->db->executeStatement(
            "UPDATE customer_account SET status = 'active', password_hash = ?, confirmed_at = ?, security_version = security_version + 1, version = version + 1"
            . " WHERE id = ? AND security_version = ? AND status = 'invited'",
            [$passwordHash, $at, $accountId, $securityVersion],
            [ParameterType::STRING, Types::DATETIME_IMMUTABLE, ParameterType::STRING, ParameterType::INTEGER],
        );
    }

    public function deactivate(array $holders): bool
    {
        return $this->turned($holders, static fn (AccountHolder $holder): array => [AccountState::Deactivated, $holder->state]);
    }

    public function reactivate(array $holders): bool
    {
        return $this->turned($holders, static fn (AccountHolder $holder): array => [$holder->returnsTo, null]);
    }

    public function credentialsById(string $accountId): ?CustomerCredentials
    {
        $row = $this->db->fetchAssociative(self::SELECT . ' WHERE a.id = ?', [$accountId]);

        return false === $row ? null : $this->credentials($row);
    }

    public function changePassword(string $accountId, int $securityVersion, #[\SensitiveParameter] string $passwordHash): ?int
    {
        $written = $this->db->executeStatement(
            "UPDATE customer_account SET password_hash = ?, security_version = security_version + 1, version = version + 1 WHERE id = ? AND security_version = ? AND status = 'active'",
            [$passwordHash, $accountId, $securityVersion],
            [ParameterType::STRING, ParameterType::STRING, ParameterType::INTEGER],
        );

        // The statement matched exactly the version the caller named, so the one it wrote is the next: no second read.
        return 1 === $written ? $securityVersion + 1 : null;
    }

    public function raiseVersion(string $accountId, int $securityVersion): ?int
    {
        $written = $this->db->executeStatement(
            "UPDATE customer_account SET security_version = security_version + 1, version = version + 1 WHERE id = ? AND security_version = ? AND status = 'active'",
            [$accountId, $securityVersion],
            [ParameterType::STRING, ParameterType::INTEGER],
        );

        return 1 === $written ? $securityVersion + 1 : null;
    }

    public function signedIn(string $accountId, int $securityVersion, \DateTimeImmutable $at): bool
    {
        return 1 === $this->db->executeStatement(
            "UPDATE customer_account SET last_login_at = ? WHERE id = ? AND security_version = ? AND status = 'active'"
            . " AND EXISTS (SELECT 1 FROM customer_person p JOIN customer c ON c.id = p.customer_id WHERE p.id = customer_account.person_id AND c.status = 'active')",
            [$at, $accountId, $securityVersion],
            [Types::DATETIME_IMMUTABLE, ParameterType::STRING, ParameterType::INTEGER],
        );
    }

    public function ofPerson(PersonId $person): ?AccountFacts
    {
        $row = $this->db->fetchAssociative('SELECT id, status, created_at, invited_at, confirmed_at, last_login_at FROM customer_account WHERE person_id = ?', [$person->value], [ParameterType::STRING]);

        if (false === $row) {
            return null;
        }

        return new AccountFacts(
            (string) $row['id'],
            AccountState::tryFrom((string) $row['status'])->value ?? 'unknown',
            $this->time($row['created_at']) ?? throw new \LogicException('A customer account without a creation time.'),
            $this->time($row['invited_at']),
            $this->time($row['confirmed_at']),
            $this->time($row['last_login_at']),
        );
    }

    public function remove(string $accountId, int $securityVersion): bool
    {
        return 1 === $this->db->executeStatement(
            "DELETE FROM customer_account WHERE id = ? AND security_version = ? AND status = 'active'",
            [$accountId, $securityVersion],
            [ParameterType::STRING, ParameterType::INTEGER],
        );
    }

    public function grant(string $email, CustomerId $customer, #[\SensitiveParameter] string $passwordHash, \DateTimeImmutable $at): ?array
    {
        return $this->db->transactional(function () use ($email, $customer, $passwordHash, $at): ?array {
            $person = $this->db->fetchAssociative("SELECT p.id, p.customer_id FROM customer_person p JOIN customer c ON c.id = p.customer_id WHERE p.email = ? AND c.id = ? AND c.status = 'active'", [$email, $customer->value]);

            if (false === $person) {
                return null;
            }
            $account = $this->db->fetchAssociative('SELECT id, status, security_version FROM customer_account WHERE person_id = ?', [$person['id']]);

            if (false !== $account) {
                $id = (string) $account['id'];

                // Only an active account gets a new password. Every other one keeps its state, and the answer names it;
                // a state this version does not know is never taken for one it knows.
                if ('active' !== $account['status']) {
                    return [\in_array($account['status'], ['invited', 'deactivated'], true) ? $account['status'] : 'unknown_state', $id];
                }
                $replaced = $this->db->executeStatement(
                    "UPDATE customer_account SET password_hash = ?, security_version = security_version + 1, version = version + 1 WHERE id = ? AND person_id = ? AND security_version = ? AND status = 'active'"
                    . " AND EXISTS (SELECT 1 FROM customer_person p JOIN customer c ON c.id = p.customer_id WHERE p.id = customer_account.person_id AND p.email = ? AND c.id = ? AND c.status = 'active')",
                    [$passwordHash, $id, $person['id'], (int) $account['security_version'], $email, $customer->value],
                    [ParameterType::STRING, ParameterType::STRING, ParameterType::STRING, ParameterType::INTEGER, ParameterType::STRING, ParameterType::STRING],
                );

                return 1 === $replaced ? ['updated', $id] : null;
            }

            // A new account changes what staff may do with the person (R-31-117): the customer's revision rises in this
            // transaction, so a staff write that read the person without the account loses its compare-and-set.
            $raised = $this->db->executeStatement(
                "UPDATE customer SET revision = revision + 1 WHERE id = ? AND status = 'active' AND EXISTS (SELECT 1 FROM customer_person p WHERE p.id = ? AND p.customer_id = customer.id AND p.email = ?) AND NOT EXISTS (SELECT 1 FROM customer_person o WHERE o.customer_id = customer.id AND o.id <> ?)",
                [$person['customer_id'], $person['id'], $email, $person['id']],
                [ParameterType::STRING, ParameterType::STRING, ParameterType::STRING, ParameterType::STRING],
            );

            return 1 === $raised ? ['created', $this->insert(new PersonId((string) $person['id']), $passwordHash, $at)] : null;
        });
    }

    private function insert(PersonId $person, #[\SensitiveParameter] string $passwordHash, \DateTimeImmutable $at): string
    {
        $id = Uuid::v7()->toRfc4122();
        $this->db->insert('customer_account', [
            'id'               => $id,
            'person_id'        => $person->value,
            'password_hash'    => $passwordHash,
            'status'           => 'active',
            'security_version' => 1,
            'version'          => 1,
            'confirmed_at'     => $at,
            'created_at'       => $at,
        ], ['confirmed_at' => Types::DATETIME_IMMUTABLE, 'created_at' => Types::DATETIME_IMMUTABLE]);

        return $id;
    }

    /**
     * The state changes with the security version, so every session of the account and every link bound to it ends. The
     * compare-and-sets are one step of its own inside the caller's transaction: when one is lost, those before it are
     * taken back, and the caller's transaction and entity manager stay usable for the next row of a bulk request.
     *
     * @param non-empty-list<AccountHolder>                                $holders accounts of one customer
     * @param \Closure(AccountHolder): array{?AccountState, ?AccountState} $turn    the next state, and the one a later reactivation gives back
     */
    private function turned(array $holders, \Closure $turn): bool
    {
        try {
            return $this->db->transactional(function () use ($holders, $turn): bool {
                if (!$this->raiseRevision($holders[0]->customerId, $holders[0]->revision)) {
                    return false;
                }

                foreach ($holders as $holder) {
                    [$to, $from] = $turn($holder);
                    $turned = $to instanceof AccountState ? $this->db->executeStatement(
                        'UPDATE customer_account SET status = ?, deactivated_from = ?, security_version = security_version + 1, version = version + 1 WHERE id = ? AND security_version = ? AND status = ?',
                        [$to->value, $from?->value, $holder->accountId, $holder->securityVersion, $holder->state?->value],
                        [ParameterType::STRING, ParameterType::STRING, ParameterType::STRING, ParameterType::INTEGER, ParameterType::STRING],
                    ) : 0;

                    if (1 !== $turned) {
                        throw new AccountMoved();
                    }
                }

                return true;
            });
        } catch (AccountMoved) {
            return false;
        }
    }

    /** @return list<?AccountHolder> one for each row, null for a customer without a person */
    private function held(string $query, string $id): array
    {
        return array_map($this->holderIn(...), $this->db->fetchAllAssociative($query, [$id], [ParameterType::STRING]));
    }

    /** @param array<string, mixed> $row */
    private function holderIn(array $row): ?AccountHolder
    {
        if (null === $row['person_id']) {
            return null;
        }
        $state = AccountState::tryFrom((string) $row['status']);
        // An account that came through the records move carries no origin: its password says whether it was ever used.
        $origin = $row['deactivated_from'] ?? (null === $row['password_hash'] ? AccountState::Invited->value : AccountState::Active->value);
        $returnsTo = AccountState::tryFrom((string) $origin);

        return new AccountHolder(
            new PersonId((string) $row['person_id']),
            new CustomerId((string) $row['customer_id']),
            (int) $row['revision'],
            'active' !== $row['customer_status'],
            (string) $row['address'],
            (string) $row['locale'],
            $this->visibleName($row),
            null === $row['id'] ? null : (string) $row['id'],
            $state,
            (int) $row['security_version'],
            AccountState::Deactivated === $state && AccountState::Deactivated !== $returnsTo ? $returnsTo : null,
        );
    }

    private function time(mixed $value): ?\DateTimeImmutable
    {
        $time = $this->db->convertToPHPValue($value, Types::DATETIME_IMMUTABLE);

        return $time instanceof \DateTimeImmutable ? $time : null;
    }

    /** @param array<string, mixed> $row */
    private function credentials(array $row): CustomerCredentials
    {
        $hash = $row['password_hash'];

        return new CustomerCredentials($this->account($row), \is_string($hash) && '' !== $hash ? $hash : null, (string) $row['address'], (string) $row['locale']);
    }

    /** @param array<string, mixed> $row */
    private function account(array $row): CustomerAccount
    {
        return new CustomerAccount(
            (string) $row['id'],
            new PersonId((string) $row['person_id']),
            new CustomerId((string) $row['customer_id']),
            (int) $row['security_version'],
            'active' === $row['status'] && 'active' === $row['customer_status'],
            $this->visibleName($row),
        );
    }

    /**
     * The person sees a name they entered themselves or one that was shared with them, never one that only staff
     * typed (R-31-70, R-31-72).
     *
     * @param array<string, mixed> $row
     */
    private function visibleName(array $row): ?string
    {
        $own = 'customer' === ($row['profile_source'] ?? null) || null !== ($row['shared_at'] ?? null);
        $name = $own ? trim(trim((string) ($row['first_name'] ?? '')) . ' ' . trim((string) ($row['last_name'] ?? ''))) : '';

        return '' === $name ? null : $name;
    }
}
