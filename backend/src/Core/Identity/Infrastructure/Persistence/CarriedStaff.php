<?php

declare(strict_types=1);

namespace App\Core\Identity\Infrastructure\Persistence;

use App\Core\Identity\Application\AccountErasureLedger;
use App\Core\Identity\Application\ReplayAccountErasures;
use App\Core\Identity\Application\ResetMailRecords;
use App\Core\Shared\Application\Records\CarriedRecords;
use App\Core\Shared\Application\Records\ErasedPersons;
use App\Core\Shared\Application\Records\ForgetsPersons;
use App\Core\Shared\Application\Records\IdKind;
use App\Core\Shared\Application\Records\JoinsRecords;
use App\Core\Shared\Application\Records\PersonErasureLog;
use App\Core\Shared\Application\Records\RecordLosses;
use App\Core\Shared\Application\Records\RecordReferences;
use App\Core\Shared\Application\Records\RecordsRefused;
use App\Core\Shared\Application\Records\RecordTable;
use App\Core\Shared\Application\StoragePath;
use App\Core\Shared\Infrastructure\Records\PrivateFiles;
use Doctrine\DBAL\Connection;
use Symfony\Component\DependencyInjection\Attribute\AsTaggedItem;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * Staff accounts with the password hash (Argon2id, independent of any host key), the roles and the same id, so that every record keeps
 * its author. Sessions, remembered devices and open links stay behind. The Customer profile goes to Customers.
 */
#[AsTaggedItem(priority: 70)]
final readonly class CarriedStaff implements CarriedRecords, RecordLosses, PersonErasureLog, JoinsRecords, ForgetsPersons
{
    /** Written out: the profile leaves the code with the switch to two areas (#2516), old files still hold it. */
    private const string CUSTOMER = 'ROLE_CUSTOMER';
    private const string LOG = 'account-erasures.jsonl';

    /** Whose id a private mail record holds, by its entry (`DoctrineResetMailRecords`). */
    private const array ENTRIES = ['admin' => IdKind::Staff, 'account' => IdKind::CustomerAccount, 'person' => IdKind::Person, 'signup' => IdKind::Registration];

    public function __construct(
        private Connection $db,
        private ReplayAccountErasures $replay,
        private AccountErasureLedger $ledger,
        private ResetMailRecords $notices,
        #[Autowire('%app.identity.ledger_dir%')]
        private string $ledgerDirectory,
    ) {
    }

    public function tables(): array
    {
        return [
            new RecordTable('Staff', 'app_user', 'id version:int registered_at:time registration_expired:bool email:single display_name:nfc password_hash profiles:json status prior_status deactivated_from locale security_version:int created_at:time last_login_at:time locale_chosen_at:time', source: $this->staff(...), adapt: $this->known(...), differs: 'customers without a staff role become persons in the table customer'),
            new RecordTable('Outbox', 'reset_mail_record', 'id user_id entry', source: $this->resetMails(...), adapt: $this->owned(...), differs: 'the link between a mail and the old account of a customer arrives under the id of the person'),
            new RecordTable('References', 'reference:customer_mail', 'id account', source: $this->customerMails(...), adapt: $this->remember(...), helper: true),
        ];
    }

    public function losses(): array
    {
        $links = \count(iterator_to_array($this->areaMails(orphaned: true), false));

        return 0 === $links ? [] : [['table' => 'reset_mail_record', 'count' => $links, 'reason' => 'links between a password mail and the account of a customer; the mail itself comes along']];
    }

    public function logName(): string
    {
        return self::LOG;
    }

    public function logPath(): string
    {
        try {
            return StoragePath::entry($this->ledgerDirectory, self::LOG);
        } catch (\RuntimeException) {
            throw PrivateFiles::unavailable($this->ledgerDirectory);
        }
    }

    public function replayCommand(): string
    {
        return 'app:account:replay-erasures ' . $this->logPath();
    }

    public function replay(): int
    {
        return ($this->replay)($this->logPath());
    }

    public function erasedIds(): array
    {
        return $this->ledger->idsFrom($this->logPath());
    }

    public function erasedStaffIds(): array
    {
        return $this->ledger->staffIdsFrom($this->logPath());
    }

    /**
     * The mail about a password names nobody; only this link leads from the person to the mail. An old customer account is gone,
     * so the link names the person, and a deletion of that person finds the mail.
     */
    public function joinRecords(RecordReferences $references): void
    {
        foreach ($references->all(RecordReferences::ACCOUNT_MAIL) as $record => $account) {
            $person = $references->personOf($account);

            if (null !== $person) {
                $this->db->insert('reset_mail_record', ['id' => $record, 'user_id' => $person, 'entry' => 'person']);
            }
        }
    }

    /**
     * The links of customers are there and lose their owner now, which the replay after the commit looks for. An erased account that
     * did not come along has none yet, and the replay finds its mails only through one.
     */
    public function forgetPersons(ErasedPersons $persons): void
    {
        foreach (array_intersect($persons->references->all(RecordReferences::ACCOUNT_MAIL), $persons->ids) as $record => $account) {
            if (null === $persons->references->personOf($account)) {
                $this->db->insert('reset_mail_record', ['id' => $record, 'user_id' => $account, 'entry' => 'admin']);
            }
        }
    }

    /** @return iterable<array<string, mixed>> */
    private function staff(): iterable
    {
        foreach ($this->db->iterateAssociative('SELECT * FROM app_user ORDER BY id') as $row) {
            $profiles = array_values(array_diff((array) json_decode((string) $row['profiles'], true, 4, \JSON_THROW_ON_ERROR), [self::CUSTOMER]));

            if ([] !== $profiles) {
                yield ['profiles' => json_encode($profiles, \JSON_THROW_ON_ERROR)] + $row;
            }
        }
    }

    /**
     * Reset mails of staff, and the notices of accounts that come along with the customer area: a later erasure finds the
     * mail only through this row. The others would be orphans in the new installation, and the next replay deletes orphans.
     *
     * @return iterable<array<string, mixed>>
     */
    private function resetMails(): iterable
    {
        yield from $this->accountMails(staff: true);

        yield from $this->areaMails(orphaned: false);
    }

    /**
     * The rows of areas with their own accounts, by whether their account is still there.
     *
     * @return iterable<array<string, mixed>>
     */
    private function areaMails(bool $orphaned): iterable
    {
        $orphans = array_flip(iterator_to_array($this->notices->orphanedRecordIds(), false));

        foreach ($this->db->iterateAssociative("SELECT id, user_id, entry FROM reset_mail_record WHERE entry <> 'admin' ORDER BY id") as $row) {
            if (isset($orphans[(string) $row['id']]) === $orphaned) {
                yield $row;
            }
        }
    }

    /** @return iterable<array<string, mixed>> */
    private function customerMails(): iterable
    {
        foreach ($this->accountMails(staff: false) as $row) {
            yield ['id' => $row['id'], 'account' => $row['user_id']];
        }
    }

    /** @return iterable<array<string, mixed>> */
    private function accountMails(bool $staff): iterable
    {
        $accounts = [];

        foreach ($this->staff() as $row) {
            $accounts[(string) $row['id']] = true;
        }

        foreach ($this->db->iterateAssociative("SELECT id, user_id, entry FROM reset_mail_record WHERE entry = 'admin' ORDER BY id") as $row) {
            if (isset($accounts[(string) $row['user_id']]) === $staff) {
                yield $row;
            }
        }
    }

    /**
     * @param array<string, bool|int|string|null> $row
     *
     * @return array<string, bool|int|string|null>
     */
    private function known(array $row, RecordReferences $references): array
    {
        $references->owners->enter(IdKind::Staff, (string) $row['id']);

        return $row;
    }

    /**
     * @param array<string, bool|int|string|null> $row
     *
     * @return array<string, bool|int|string|null>
     */
    private function owned(array $row, RecordReferences $references): array
    {
        $references->owners->enter(self::ENTRIES[(string) $row['entry']] ?? throw new RecordsRefused('The record file holds a private mail record with an owner this release does not know.'), (string) $row['user_id']);

        return $row;
    }

    /** @param array<string, bool|int|string|null> $row */
    private function remember(array $row, RecordReferences $references): null
    {
        $references->owners->enter(IdKind::OldAccount, (string) $row['account']);
        $references->set(RecordReferences::ACCOUNT_MAIL, (string) $row['id'], (string) $row['account']);

        return null;
    }
}
