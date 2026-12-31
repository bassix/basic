<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Application;

use App\Core\Mail\Application\MailDispatcher;
use App\Core\Mail\Application\MailSuppressionLookup;
use App\Core\Newsletter\Domain\ConsentRecord;
use App\Core\Newsletter\Domain\Subscriber;
use App\Core\Newsletter\Domain\SubscriberName;
use App\Core\Newsletter\Domain\SubscriberStatus;
use App\Core\Shared\Application\AntiSpam\AntiSpamSettings;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\MailConfiguration;
use App\Core\Shared\Application\NotificationRequest;
use App\Core\Shared\Application\QueueBacklog;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use App\Core\Site\Application\SiteBrandReader;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Uid\Uuid;

/**
 * The CSV import (R-30-22). Columns `email` (required), `name`, `locale`, `consented_at`, `source`, `evidence`, `list` (the keys of lists, separated by `|`; an unknown key skips the row); a BOM, CRLF, LF
 * or CR line ends and `,` or `;` are accepted; cells other than `name` lose their control characters and a cell that would start a
 * formula in the address column is refused (the other cells are stored as text and neutralised on export). Imported
 * addresses start `pending` and get the confirmation mail; the import fills at most half of the mail queue and never uses
 * the public sign-up budget, and a row without room is stored as `pending` (`waiting`) and mailed by `SendWaitingConfirmations` as the queue drains. A
 * `confirmed` import needs an attestation text and, per row, `consented_at` (a past date) and `source`; those rows
 * become `confirmed` with a consent record `imported` that holds the evidence, and a row without them is skipped. Rows
 * with an invalid, role-based, duplicate, known, unsubscribed, suppressed or erased address are skipped and listed.
 * Optional names use SubscriberName without cleaning controls or removing an export's protective apostrophe.
 *
 * @phpstan-type Report array{mode: string, rows: int, created: int, mailed: int, waiting: int, waitingHours: int, skipped: int, reasons: array<string, int>, skippedRows: list<array{line: int, reason: string}>}
 */
final readonly class ImportSubscribers
{
    public const int MAX_BYTES = 5242880;

    public const int MAX_ROWS = 50000;

    public const int ATTESTATION_MAX = 400;

    private const int CELL_MAX = 250;

    /** Rows written per flush: the unit of work is emptied after each batch, so the cost per row stays flat. */
    private const int BATCH = 100;

    private const array ROLES = ['abuse', 'admin', 'administrator', 'billing', 'contact', 'hello', 'help', 'hostmaster', 'info', 'mail', 'marketing', 'no-reply', 'noreply', 'office', 'postmaster', 'root', 'sales', 'security', 'support', 'webmaster'];

    public function __construct(
        private Subscribers $subscribers,
        private ConsentRecords $consents,
        private NewsletterLists $lists,
        private NewsletterErasures $erasures,
        private NewsletterTokens $tokens,
        private ConfirmationMails $confirmations,
        private MailSuppressionLookup $suppressions,
        private MailDispatcher $mails,
        private QueueBacklog $queue,
        private AntiSpamSettings $settings,
        private NewsletterQuota $quota,
        private Transaction $transaction,
        #[Autowire(service: 'app.limiter_lock_factory')]
        private LockFactory $locks,
        private SiteBrandReader $brand,
        private Clock $clock,
        private LoggerInterface $securityLogger,
    ) {
    }

    /**
     * @return Report
     *
     * @throws Rejected 422 for a file that is no usable CSV, a `confirmed` import without attestation
     */
    public function __invoke(string $csv, bool $confirmed, string $attestation, string $actor): array
    {
        $attestation = CsvCells::clean($attestation);

        if ($confirmed && '' === $attestation) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'attestation', 'code' => 'required']]);
        }

        if (mb_strlen($attestation) > self::ATTESTATION_MAX) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'attestation', 'code' => 'too_long']]);
        }
        $rows = $this->parse($csv);
        $lock = $this->locks->createLock(QueueBacklog::ADMISSION_LOCK, QueueBacklog::ADMISSION_LOCK_TTL);
        $lock->acquire(true);

        try {
            $report = $this->transaction->runWriting(fn (): array => $this->import($rows, $confirmed, $attestation));
        } finally {
            $lock->release();
        }
        $this->securityLogger->info('Newsletter subscribers imported.', ['event' => 'newsletter_import', 'actor' => $actor, 'mode' => $report['mode'], 'rows' => $report['rows'], 'created' => $report['created'], 'skipped' => $report['skipped']]);

        return $report;
    }

    /** @return list<array<string, string>> the rows keyed by the lowercase header; a blank line is not a row */
    private function parse(string $csv): array
    {
        if (\strlen($csv) > self::MAX_BYTES || !mb_check_encoding($csv, 'UTF-8')) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'csv', 'code' => 'invalid']]);
        }
        $csv = str_replace(["\r\n", "\r"], "\n", preg_replace('/^\xEF\xBB\xBF/', '', $csv) ?? '');
        $delimiter = 1 === preg_match('/^[^\n]*;/', $csv) && 1 !== preg_match('/^[^\n]*,/', $csv) ? ';' : ',';
        $handle = fopen('php://memory', 'r+');

        if (false === $handle) {
            throw new \RuntimeException('No memory stream.');
        }
        fwrite($handle, $csv);
        rewind($handle);
        $header = fgetcsv($handle, null, $delimiter, '"', '');
        $columns = \is_array($header) ? array_map(static fn (?string $name): string => mb_strtolower(CsvCells::clean((string) $name)), $header) : [];

        if (!\in_array('email', $columns, true)) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'csv', 'code' => 'email_column_missing']]);
        }
        $rows = [];

        while (false !== ($cells = fgetcsv($handle, null, $delimiter, '"', ''))) {
            if ([null] === $cells) {
                continue;
            }

            if (self::MAX_ROWS <= \count($rows)) {
                throw new Rejected(Rejection::Validation, violations: [['field' => 'csv', 'code' => 'too_many_rows']]);
            }
            $row = ['line' => (string) (\count($rows) + 2)];

            foreach ($columns as $index => $name) {
                $row[$name] = 'name' === $name ? ($cells[$index] ?? '') : CsvCells::clean($cells[$index] ?? '');
            }
            $rows[] = $row;
        }
        fclose($handle);

        return $rows;
    }

    /**
     * @param list<array<string, string>> $rows
     *
     * @return Report
     */
    private function import(array $rows, bool $confirmed, string $attestation): array
    {
        $brand = ($this->brand)() ?? throw new \LogicException('The site settings row is missing; run the seed.');
        $now = $this->clock->now();
        $report = ['mode' => $confirmed ? 'confirmed' : 'pending', 'rows' => \count($rows), 'created' => 0, 'mailed' => 0, 'waiting' => 0, 'waitingHours' => 0, 'skipped' => 0, 'reasons' => [], 'skippedRows' => []];
        $seen = [];
        $listIds = [];

        foreach ($this->lists->all() as $list) {
            $listIds[$list->key()] = $list->id;
        }
        // The import never draws on the public sign-up budget: it may fill at most half of the mail queue, which keeps
        // room for the contact, reset and invitation mails; rows without room wait for `SendWaitingConfirmations`.
        $room = min(intdiv($this->settings->queueMax(), 2) - $this->queue->queued(), $this->quota->remaining());
        $pending = 0;

        foreach ($rows as $row) {
            $line = (int) $row['line'];
            $address = mb_strtolower($row['email'] ?? '');
            $reason = $this->refusal($address, $seen);
            $seen[$address] = true;
            $name = null;

            if (null === $reason) {
                try {
                    $name = SubscriberName::normalize($row['name'] ?? null);
                } catch (\InvalidArgumentException) {
                    $reason = 'invalid_name';
                }
            }
            $evidence = null;
            $consentedAt = null;

            if (null === $reason && $confirmed) {
                $consentedAt = $this->date($row['consented_at'] ?? '', $now);
                $source = $row['source'] ?? '';
                $reason = !$consentedAt instanceof \DateTimeImmutable || '' === $source ? 'no_evidence' : null;
                $evidence = 'attested: ' . $attestation . '; source: ' . $source . '; proof: ' . ($row['evidence'] ?? '');
            } elseif (null === $reason && '' !== ($row['source'] ?? '') . ($row['evidence'] ?? '')) {
                $evidence = 'source: ' . ($row['source'] ?? '') . '; proof: ' . ($row['evidence'] ?? '');
            }

            $memberOf = [];

            foreach (array_filter(array_map(trim(...), explode('|', mb_strtolower($row['list'] ?? ''))), static fn (string $key): bool => '' !== $key) as $key) {
                if (!isset($listIds[$key])) {
                    $reason ??= 'unknown_list';

                    continue;
                }
                $memberOf[$listIds[$key]] = $key;
            }

            if (null === $reason && (mb_strlen($row['source'] ?? '') > self::CELL_MAX || mb_strlen($row['evidence'] ?? '') > self::CELL_MAX)) {
                $reason = 'too_long';
            }

            if (null !== $reason) {
                ++$report['skipped'];
                $report['reasons'][$reason] = ($report['reasons'][$reason] ?? 0) + 1;
                $report['skippedRows'][] = ['line' => $line, 'reason' => $reason];

                continue;
            }
            $locale = \in_array($row['locale'] ?? '', $brand->locales, true) ? $row['locale'] : $brand->defaultLocale;
            $textVersion = $confirmed ? hash('sha256', $attestation) : hash('sha256', 'import');
            $subscriber = new Subscriber(Uuid::v7()->toRfc4122(), $address, $locale, $textVersion, $now);
            $subscriber->changeName($name);
            $mail = null;

            if ($consentedAt instanceof \DateTimeImmutable) {
                $subscriber->adoptConsent($consentedAt);
            } elseif ($room > 0) {
                --$room;
                $mail = $this->confirmations->prepare($subscriber);
            }
            $this->subscribers->stage($subscriber);

            foreach ($memberOf as $listId => $listKey) {
                $this->lists->stage($listId, $subscriber->id, $now);
                $this->consents->stage(ListConsent::record($subscriber, ConsentRecord::LIST_JOINED, $listKey, ConsentRecord::SOURCE_IMPORT, $now));
            }
            $this->consents->stage(new ConsentRecord(Uuid::v7()->toRfc4122(), $subscriber->id, ConsentRecord::PURPOSE_NEWSLETTER, $confirmed ? ConsentRecord::IMPORTED : ConsentRecord::REQUESTED, $textVersion, $locale, ConsentRecord::SOURCE_IMPORT, $consentedAt ?? $now, $evidence));
            ++$report['created'];

            if ($mail instanceof NotificationRequest) {
                $this->mails->dispatch($mail);
                ++$report['mailed'];
            } elseif (!$confirmed) {
                ++$report['waiting'];
            }

            if (0 === ++$pending % self::BATCH) {
                $this->subscribers->flushAndClear();
            }
        }
        $this->subscribers->flushAndClear();
        $report['waitingHours'] = $report['waiting'] > 0 ? (int) ceil($report['waiting'] / max(1, $this->quota->bulkPerHour())) : 0;

        return $report;
    }

    /** @param array<string, true> $seen the reason the address is not imported, null when it is */
    private function refusal(string $address, array $seen): ?string
    {
        if ('' === $address) {
            return 'invalid';
        }

        if (isset($seen[$address])) {
            return 'duplicate';
        }

        if (\strlen($address) > 254 || str_contains("=+-@\t\r", $address[0]) || !MailConfiguration::isAddress($address)) {
            return 'invalid';
        }

        if (\in_array(explode('@', $address)[0], self::ROLES, true)) {
            return 'role';
        }

        if ($this->erasures->has($this->tokens->addressHash($address))) {
            return 'erased';
        }

        if ($this->suppressions->isSuppressed($address)) {
            return 'suppressed';
        }
        $known = $this->subscribers->byEmail($address);

        if (!$known instanceof Subscriber) {
            return null;
        }

        return SubscriberStatus::Unsubscribed === (SubscriberStatus::Trash === $known->status() ? $known->restorationStatus() : $known->status()) ? 'unsubscribed' : 'known';
    }

    /** A day (`2025-03-01`) or an ISO 8601 moment that is not in the future; anything else is no evidence. */
    private function date(string $value, \DateTimeImmutable $now): ?\DateTimeImmutable
    {
        if (1 !== preg_match('/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})?)?$/D', $value)) {
            return null;
        }

        try {
            $at = new \DateTimeImmutable($value, new \DateTimeZone('UTC'));
        } catch (\Exception) {
            return null;
        }

        return $at > $now ? null : $at;
    }
}
