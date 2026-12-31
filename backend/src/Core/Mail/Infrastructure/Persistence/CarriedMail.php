<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Persistence;

use App\Core\Mail\Application\ForgetMailRecords;
use App\Core\Shared\Application\Records\CarriedRecords;
use App\Core\Shared\Application\Records\ErasedPersons;
use App\Core\Shared\Application\Records\ForgetsPersons;
use App\Core\Shared\Application\Records\GuardedRecords;
use App\Core\Shared\Application\Records\IdKind;
use App\Core\Shared\Application\Records\JoinsRecords;
use App\Core\Shared\Application\Records\RecordFiles;
use App\Core\Shared\Application\Records\RecordObstacle;
use App\Core\Shared\Application\Records\RecordReferences;
use App\Core\Shared\Application\Records\RecordTable;
use App\Core\Shared\Application\StoragePath;
use App\Core\Shared\Infrastructure\Records\PrivateFiles;
use Doctrine\DBAL\Connection;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * The outbox with its stored mails: an answer to an earlier staff reply is matched through them. The limits of 90 and 365 days go on by
 * date. A mail that still waits never leaves the new installation. Passwords of the mail account stay sealed with SECRETS_KEY.
 */
final readonly class CarriedMail implements CarriedRecords, GuardedRecords, RecordFiles, JoinsRecords, ForgetsPersons
{
    private const string REASON = 'carried_over';

    public function __construct(private Connection $db, private ForgetMailRecords $records, #[Autowire('%app.mail_dir%')] private string $root)
    {
    }

    public function tables(): array
    {
        return [
            new RecordTable('Settings', 'mail_account', 'id version:int label:nfc from_name:nfc smtp_host smtp_port:int smtp_encryption smtp_username smtp_password smtp_verified:bool smtp_activated:bool smtp_verified_fingerprint imap_host imap_port:int imap_encryption imap_username imap_password imap_verified:bool reply_mode copy_mode sent_folder paused:bool signature:json journal:json', replaces: [['id']]),
            new RecordTable('Outbox', 'mail_intent', 'id occasion record_id role address account_owner_id payload:json status attempts:int takeovers:int claimed_at:time claimed_by accepted_at:time budgeted_at:time failure_reason created_at:time transport_account_id transport_account_version:int transport_fingerprint transport_route snapshot_sha256 snapshot_sidecar_sha256 snapshot_size:int snapshot_path content_pruned_at:time message_id recipient_name subject resend_of in_reply_to', adapt: $this->intent(...)),
            new RecordTable('Outbox', 'mail_event', 'id intent_id dimension state at:time reason'),
            new RecordTable('Outbox', 'mail_archive', 'id intent_id account_id account_version:int imap_fingerprint folder message_id message_date:time created_at:time status attempts:int append_attempts:int takeovers:int claimed_at:time claimed_by uid_validity:int uid:int failure_reason stored_at:time', adapt: $this->copy(...)),
            new RecordTable('Outbox', 'mail_delivery_report', 'id report_hash intent_id address outcome status_code received_at:time'),
            new RecordTable('Outbox', 'mail_suppression', 'id address reason status_code created_at:time lifted_at:time lifted_by'),
            new RecordTable('Outbox', 'mail_bounce_cursor', 'source_key uid_validity:int last_uid:int updated_at:time', ['source_key']),
        ];
    }

    public function obstacles(): array
    {
        $waiting = (int) $this->db->fetchOne("SELECT COUNT(*) FROM mail_intent WHERE status IN ('queued', 'sending')") + (int) $this->db->fetchOne("SELECT COUNT(*) FROM mail_archive WHERE status IN ('pending', 'storing')");
        $erasing = (int) $this->db->fetchOne('SELECT COUNT(*) FROM mail_content_erasure');
        $obstacles = [];

        if ($waiting > 0) {
            $obstacles[] = new RecordObstacle('waiting-mail', \sprintf('%d mails or copies for the Sent folder still wait and would never leave. Let the worker finish.', $waiting), true);
        }

        if ($erasing > 0) {
            $obstacles[] = new RecordObstacle('mail-erasure', 'Private mail files still wait for their deletion. Run app:mail:drain-erasures.');
        }

        return $obstacles;
    }

    public function marks(): array
    {
        return [];
    }

    /**
     * The mails of an old account that became somebody who was a customer already go to that customer: the old id is in no
     * table any more, and no erasure would ask for it. The mails of somebody who is staff stay with the staff account.
     *
     * Only here, after the last row, is it known whose id a mail holds.
     */
    public function joinRecords(RecordReferences $references): void
    {
        foreach (array_map(strval(...), $this->db->fetchFirstColumn('SELECT DISTINCT account_owner_id FROM mail_intent WHERE account_owner_id IS NOT NULL')) as $account) {
            if ($references->owners->has(IdKind::Staff, $account) || $references->owners->has(IdKind::Registration, $account)) {
                continue;
            }
            // A person, an account or somebody who is gone, but never a customer: mails go to persons.
            $references->owners->enter(IdKind::OldAccount, $account);
            $person = $references->personOf($account);

            if (null !== $person && $person !== $account) {
                $this->db->update('mail_intent', ['account_owner_id' => $person], ['account_owner_id' => $account]);
            }
        }
    }

    /**
     * The mails of the account are the work of the replay, which asks for the id in the log. A mail can name the same person by
     * another one: the person whom the old account became, or an account of the customer area. So it gets the id in the log
     * here. A blocked address stays blocked, but not in plain text, unless somebody else still has it. The customers are gone
     * by now (priority of `CarriedCustomers`).
     */
    public function forgetPersons(ErasedPersons $persons): void
    {
        foreach ($persons->aliases as $alias => $logged) {
            $this->db->update('mail_intent', ['account_owner_id' => $logged], ['account_owner_id' => $alias]);
        }
        $this->records->forgetAddressesWithoutReason($persons->addresses);
    }

    public function store(): string
    {
        return 'mail';
    }

    public function root(): string
    {
        try {
            return StoragePath::folder($this->root);
        } catch (\RuntimeException) {
            throw PrivateFiles::unavailable($this->root);
        }
    }

    public function pattern(): string
    {
        return '/^[0-9]{4}\/(?:0[1-9]|1[0-2])\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.eml(?:\.json)?$/D';
    }

    public function folders(): string
    {
        return '/^[0-9]{4}(?:\/(?:0[1-9]|1[0-2]))?$/D';
    }

    public function paths(): iterable
    {
        foreach ($this->db->iterateColumn('SELECT snapshot_path FROM mail_intent WHERE snapshot_path IS NOT NULL ORDER BY id') as $path) {
            yield (string) $path;

            yield $path . '.json';
        }
    }

    /**
     * @param array<string, bool|int|string|null> $row
     *
     * @return array<string, bool|int|string|null>
     */
    private function intent(array $row, RecordReferences $references): array
    {
        if (!\in_array($row['status'], ['queued', 'sending'], true)) {
            return $row;
        }
        $references->note('Waiting mails that arrive cancelled', (string) $row['id']);

        return ['status' => 'cancelled', 'failure_reason' => self::REASON, 'payload' => null, 'claimed_at' => null, 'claimed_by' => null] + $row;
    }

    /**
     * @param array<string, bool|int|string|null> $row
     *
     * @return array<string, bool|int|string|null>
     */
    private function copy(array $row, RecordReferences $references): array
    {
        if (!\in_array($row['status'], ['pending', 'storing'], true)) {
            return $row;
        }
        $references->note('Copies for the Sent folder that are never stored there', (string) $row['id']);

        return ['status' => 'skipped', 'failure_reason' => self::REASON, 'claimed_at' => null, 'claimed_by' => null] + $row;
    }
}
