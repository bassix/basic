<?php

declare(strict_types=1);

namespace App\Core\Contact\Infrastructure\Persistence;

use App\Core\Contact\Application\ContactDeletionLedger;
use App\Core\Contact\Application\ReplayContactDeletions;
use App\Core\Shared\Application\Records\CarriedRecords;
use App\Core\Shared\Application\Records\ErasureLog;
use App\Core\Shared\Application\Records\GuardedRecords;
use App\Core\Shared\Application\Records\RecordFiles;
use App\Core\Shared\Application\Records\RecordObstacle;
use App\Core\Shared\Application\Records\RecordTable;
use App\Core\Shared\Application\StoragePath;
use App\Core\Shared\Infrastructure\Records\PrivateFiles;
use Doctrine\DBAL\Connection;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * Enquiries with their conversation, notes and attachments, Trash and Spam included. The import cursor keeps old replies from arriving twice
 * and goes on reading the older mails where the old site stopped.
 */
final readonly class CarriedEnquiries implements CarriedRecords, GuardedRecords, RecordFiles, ErasureLog
{
    public function __construct(
        private Connection $db,
        private ContactDeletionLedger $ledger,
        private ReplayContactDeletions $replay,
        #[Autowire('%app.media_dir%/contact-attachments')]
        private string $attachments,
    ) {
    }

    public function tables(): array
    {
        return [
            new RecordTable('Enquiries', 'contact_request', 'id name:nfc email subject:nfc message locale status prior_status ip_hash content_hash extra:json thread_order:int created_at:time restored_at:time assignee_id unread_reply:bool reply_warning:bool reply_updated_at'),
            new RecordTable('Enquiries', 'contact_reply', 'id contact_id answer quoted:bool subject:nfc message order_key:int created_at:time author_id direction reported_from source_key uid_validity:int imap_uid:int message_id_hash attachment_present:bool attachments:json attachment_count:int automatic:bool text_state'),
            new RecordTable('Enquiries', 'contact_activity', 'id contact_id assigned:bool kind message status author_id order_key:int created_at:time'),
            new RecordTable('Enquiries', 'contact_attachment', 'id token_hash owner_hash name mime bytes:int created_at:time contact_id', source: fn (): iterable => $this->db->iterateAssociative('SELECT * FROM contact_attachment WHERE contact_id IS NOT NULL ORDER BY id'), differs: 'uploads that no enquiry claimed live for two hours and stay behind'),
            new RecordTable('Erasure log', 'contact_deletion', 'id deleted_at:time'),
            new RecordTable('Enquiries', 'contact_import_cursor', 'source_key active:bool uid_validity:int last_uid:int imported_count:int unmatched_count:int failure_count:int updated_at:time mailbox_unavailable:bool history_uid:int history_end:int has_more:bool history_failed:bool pending history_pending', ['source_key']),
        ];
    }

    public function obstacles(): array
    {
        if (null === StoragePath::kind($this->ledger->livePath())) {
            return [];
        }

        try {
            $open = $this->ledger->pendingFrom($this->ledger->livePath());
        } catch (\RuntimeException) {
            return [new RecordObstacle('contact-deletions', 'The deletion log of the enquiries cannot be read. Check it with app:contact:validate-deletions.')];
        }

        return [] === $open ? [] : [new RecordObstacle('contact-deletions', 'A deletion of an enquiry has no known outcome. Run app:contact:reconcile-deletions.')];
    }

    public function marks(): array
    {
        return [];
    }

    public function store(): string
    {
        return 'contact-attachments';
    }

    public function root(): string
    {
        try {
            return StoragePath::folder($this->attachments);
        } catch (\RuntimeException) {
            throw PrivateFiles::unavailable($this->attachments);
        }
    }

    public function pattern(): string
    {
        return '/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/D';
    }

    public function folders(): string
    {
        return '/(?!)/';
    }

    public function paths(): iterable
    {
        foreach ($this->db->iterateColumn('SELECT id FROM contact_attachment WHERE contact_id IS NOT NULL ORDER BY id') as $id) {
            yield (string) $id;
        }
    }

    public function logName(): string
    {
        return 'deletions.jsonl';
    }

    public function logPath(): string
    {
        return $this->ledger->livePath();
    }

    public function replayCommand(): string
    {
        return 'app:contact:replay-deletions ' . $this->logPath();
    }

    public function replay(): int
    {
        return ($this->replay)($this->logPath());
    }
}
