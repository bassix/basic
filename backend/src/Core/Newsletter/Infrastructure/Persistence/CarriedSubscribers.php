<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Infrastructure\Persistence;

use App\Core\Newsletter\Application\NewsletterErasureLedger;
use App\Core\Newsletter\Application\NewsletterTokens;
use App\Core\Newsletter\Application\ReplayNewsletterErasures;
use App\Core\Shared\Application\Records\CarriedRecords;
use App\Core\Shared\Application\Records\ErasureLog;
use App\Core\Shared\Application\Records\GuardedRecords;
use App\Core\Shared\Application\Records\RecordMark;
use App\Core\Shared\Application\Records\RecordNames;
use App\Core\Shared\Application\Records\RecordObstacle;
use App\Core\Shared\Application\Records\RecordReferences;
use App\Core\Shared\Application\Records\RecordTable;
use Doctrine\DBAL\Connection;

/** Subscribers with every consent event unchanged, their lists, and the newsletters with their recipients. */
final readonly class CarriedSubscribers implements CarriedRecords, GuardedRecords, ErasureLog
{
    /** The hash of this fixed address shows whether both installations have the same newsletter key. */
    private const string PROBE = 'records-carry-over@example.invalid';
    private const string MARK = 'newsletter-key';
    private const string PICTURE = '/media:([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})/i';

    public function __construct(private Connection $db, private NewsletterTokens $tokens, private NewsletterErasureLedger $ledger, private ReplayNewsletterErasures $replay)
    {
    }

    public function tables(): array
    {
        return [
            // Two consents are never merged by the machine.
            new RecordTable('Newsletter', 'newsletter_subscriber', 'id email:single name:nfc locale text_version status restoration_status restored_at:time confirm_hash confirm_expires_at:time confirm_mailed_at:time confirmed_at:time unsubscribed_at:time mails_sent:int created_at:time'),
            new RecordTable('Newsletter', 'newsletter_consent', 'id subscriber_id purpose event text_version locale source occurred_at:time evidence'),
            // The seed and a content set create lists; the old one with the same key wins. Without the default list the live site has none on purpose.
            new RecordTable('Newsletter', 'newsletter_list', 'id list_key names:json is_public:bool created_at:time', replaces: [['id'], ['list_key']], adapt: $this->listNames(...), fallback: ['id' => DefaultNewsletterListSeeder::LIST_ID]),
            new RecordTable('Newsletter', 'newsletter_list_member', 'id list_id subscriber_id created_at:time'),
            new RecordTable('Newsletter', 'newsletter_segment', 'id name:nfc criteria:json created_at:time'),
            new RecordTable('Newsletter', 'newsletter_campaign', 'id name:nfc content:json target:json status version:int scheduled_at:time expected_recipients:int started_at:time finished_at:time cursor_id skipped:int paused_reason tested_hash tested_at:time scheduled_by created_by created_at:time updated_at:time', adapt: $this->campaign(...)),
            new RecordTable('Newsletter', 'newsletter_campaign_recipient', 'id campaign_id subscriber_id ref created_at:time'),
            new RecordTable('Erasure log', 'newsletter_erasure', 'address_hash erased_at:time', ['address_hash']),
            new RecordTable('Newsletter', 'mail_newsletter_hold', 'id held:bool held_at:time resumed_at:time release_since release_reason', since: ['release_since' => null, 'release_reason' => null]),
        ];
    }

    public function obstacles(): array
    {
        $sending = (int) $this->db->fetchOne("SELECT COUNT(*) FROM newsletter_campaign WHERE status = 'sending'");

        return 0 === $sending ? [] : [new RecordObstacle('newsletter-sending', 'A newsletter is being sent. Let it finish or pause it.', true)];
    }

    public function marks(): array
    {
        return [new RecordMark(self::MARK, $this->tokens->addressHash(self::PROBE), 'NEWSLETTER_SECRET (or APP_SECRET when it is empty)')];
    }

    public function logName(): string
    {
        return 'newsletter-erasures.jsonl';
    }

    public function logPath(): string
    {
        return $this->ledger->livePath();
    }

    public function replayCommand(): string
    {
        return 'app:newsletter:replay-erasures ' . $this->logPath();
    }

    public function replay(): int
    {
        return ($this->replay)($this->logPath());
    }

    /**
     * @param array<string, bool|int|string|null> $row
     *
     * @return array<string, bool|int|string|null>
     */
    private function listNames(array $row): array
    {
        if (\is_string($row['names'])) {
            $row['names'] = RecordNames::compose($row['names'], 'en', 'de', 'pl', 'fr', 'es', 'nl', 'it');
        }

        return $row;
    }

    /**
     * @param array<string, bool|int|string|null> $row
     *
     * @return array<string, bool|int|string|null>
     */
    private function campaign(array $row, RecordReferences $references): array
    {
        $id = (string) $row['id'];
        $missing = false;
        $content = (string) preg_replace_callback(self::PICTURE, static function (array $match) use ($references, &$missing): string {
            $media = $references->get(RecordReferences::MEDIA, strtolower($match[1]));
            $missing = $missing || null === $media;

            return 'media:' . ($media ?? $match[1]);
        }, (string) $row['content']);

        if ($missing) {
            $references->note('Newsletters with a picture that is not in the content set', $id);
        }

        if ($content !== $row['content']) {
            // The hash of the test no longer fits the content, so the newsletter needs a new test by itself.
            $row = ['content' => $content] + $row;
        }

        if ('scheduled' === $row['status']) {
            $references->note('Scheduled newsletters that arrive as a draft', $id);

            return ['status' => 'draft', 'scheduled_at' => null, 'expected_recipients' => 0, 'scheduled_by' => null] + $row;
        }

        if ('sending' === $row['status']) {
            $references->note('Newsletters in delivery that arrive paused', $id);

            return ['status' => 'paused', 'paused_reason' => 'operator'] + $row;
        }

        return $row;
    }
}
