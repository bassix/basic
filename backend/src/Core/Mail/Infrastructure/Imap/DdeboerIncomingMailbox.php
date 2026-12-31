<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Imap;

use App\Core\Mail\Application\InboundBatch;
use App\Core\Mail\Application\InboundMessage;
use App\Core\Mail\Application\IncomingMailbox;
use App\Core\Mail\Domain\MailAccount;
use App\Core\Shared\Application\InboundScan;
use App\Core\Shared\Application\MailConfiguration;
use Ddeboer\Imap\ConnectionInterface;

/** Bounded, read-only INBOX import. Headers and text are untrusted until Contact correlates a stored outbound ID. */
final readonly class DdeboerIncomingMailbox implements IncomingMailbox
{
    private const int BATCH_NANOSECONDS = 30_000_000_000;
    private const int UID_WINDOW = 1000;

    /** @param (\Closure(\IMAP\Connection,int):(string|false))|null $fetchHeader */
    public function __construct(private ImapConnection $connection, private ImapListing $listing, private \Psr\Log\LoggerInterface $logger = new \Psr\Log\NullLogger(), private ?\Closure $fetchHeader = null)
    {
    }

    /** @param InboundScan<InboundMessage>|null $scan */
    public function read(MailAccount $account, string $folder, ?int $cursorUidValidity, int $afterUid, int $limit, ?InboundScan $scan = null): InboundBatch
    {
        if ($limit < 1 || $limit > 100 || $afterUid < 0 || (null !== $cursorUidValidity && $cursorUidValidity < 1)) {
            throw new \InvalidArgumentException('Invalid incoming mail cursor.');
        }

        return $this->connection->with($account, function (ConnectionInterface $connection) use ($account, $folder, $cursorUidValidity, $afterUid, $limit, $scan): InboundBatch {
            $deadline = min($scan->deadline ?? PHP_INT_MAX, hrtime(true) + self::BATCH_NANOSECONDS);
            $mailbox = $connection->getMailbox($folder);
            $stream = $connection->getResource()->getStream();

            if (!@imap_reopen($stream, $mailbox->getFullEncodedName())) {
                throw new \RuntimeException('Incoming mailbox is unavailable.');
            }
            $status = @imap_status($stream, $mailbox->getFullEncodedName(), SA_UIDVALIDITY|SA_UIDNEXT|SA_MESSAGES);

            if (false === $status || ($status->uidvalidity ?? 0) < 1 || ($status->uidnext ?? 0) < 1) {
                throw new \RuntimeException('Incoming mailbox cursor is unavailable.');
            }
            $uidValidity = (int) $status->uidvalidity;
            $reset = null !== $cursorUidValidity && $cursorUidValidity !== $uidValidity;
            $start = ($reset ? 0 : $afterUid) + 1;
            $last = (int) $status->uidnext - 1;

            if ($scan instanceof InboundScan && null === $scan->through && (null === $cursorUidValidity || $reset)) {
                // Freeze the old range. The next live read starts above this boundary.
                return new InboundBatch($account->id, null, $uidValidity, [], $last, false, true);
            }

            if (null !== $scan?->through) {
                if ($reset) {
                    throw new \RuntimeException('Historical mailbox changed.');
                }
                $last = min($last, $scan->through);
            }

            if ($start > $last) {
                return new InboundBatch($account->id, null, $uidValidity, [], $last, false, $reset);
            }
            $end = min($last, $start + self::UID_WINDOW - 1);
            $overview = $this->listing->rows($stream, $start, $end, 'incoming:' . ($scan->sourceKey ?? $account->id) . ':' . $folder, $uidValidity);
            [$messages, $highest] = $this->window($stream, $overview, $uidValidity, $start, $end, $limit, $deadline, $scan);

            return new InboundBatch($account->id, null, $uidValidity, $messages, $highest, $highest < $last, $reset);
        });
    }

    /**
     * @param array<int,object>                $rows
     * @param InboundScan<InboundMessage>|null $scan
     *
     * @return array{list<InboundMessage>,int}
     */
    private function window(\IMAP\Connection $stream, array $rows, int $uidValidity, int $start, int $end, int $limit, int|float $deadline, ?InboundScan $scan): array
    {
        usort($rows, static fn (object $left, object $right): int => ((int) ($left->uid ?? 0)) <=> ((int) ($right->uid ?? 0)));
        $messages = [];
        $highest = $end;

        foreach ($rows as $row) {
            $uid = (int) ($row->uid ?? 0);

            if ($uid < $start || $uid > $end) {
                continue;
            }

            // Allow one full live read after a slow listing. All other work uses the shared deadline.
            $firstLive = [] === $messages && null === $scan?->through;

            if (\count($messages) >= $limit || (!$firstLive && hrtime(true) >= $deadline)) {
                $highest = $uid - 1;

                break;
            }

            if ($row->unlisted ?? false) {
                $messages[] = new InboundMessage($uid, null, null, [], null, [], new \DateTimeImmutable('@0'), '', false, 0, textState: 'unreadable', fault: true);

                continue;
            }
            $size = max(0, (int) ($row->size ?? 0));
            $arrival = (int) ($row->udate ?? 0);

            if (null !== $scan?->through && $arrival < $scan->since) {
                continue;
            }

            // Commit the prefix before retrying a body that might kill this worker.
            $retry = null !== $scan?->pending && str_starts_with($scan->pending . ':', $uidValidity . ':' . $uid . ':');

            if ($retry && [] !== $messages) {
                return [$messages, $uid - 1];
            }

            $message = $this->message($stream, $uid, $size, $arrival, $scan, $firstLive ? hrtime(true) + self::BATCH_NANOSECONDS : $deadline, $uidValidity);

            if (!$message instanceof InboundMessage) {
                if ([] === $messages && !$this->connected($stream)) {
                    throw new \RuntimeException('Lost mailbox connection.');
                }

                return [$messages, $uid - 1];
            }
            $messages[] = $message;

            if ($retry) {
                return [$messages, $uid];
            }
        }

        return [$messages, $highest];
    }

    /** @param InboundScan<InboundMessage>|null $scan */
    private function message(\IMAP\Connection $stream, int $uid, int $size, int $arrivalTimestamp, ?InboundScan $scan = null, int|float $deadline = PHP_INT_MAX, int $validity = 0): ?InboundMessage
    {
        $rawHeaders = $this->fetchHeader instanceof \Closure ? ($this->fetchHeader)($stream, $uid) : @imap_fetchheader($stream, $uid, FT_UID);
        $date = $arrivalTimestamp > 0 ? new \DateTimeImmutable('@' . $arrivalTimestamp) : new \DateTimeImmutable('now', new \DateTimeZone('UTC'));

        if ((false === $rawHeaders || '' === $rawHeaders) && !$this->connected($stream)) {
            return null;
        }
        $rawHeaders = $this->selectedHeaders((string) $rawHeaders);

        if ('' === $rawHeaders) {
            $this->logFault($uid, $validity);

            return new InboundMessage($uid, null, null, [], null, [], $date, '', false, $size, fault: true);
        }
        $unfolded = preg_replace('/\r?\n[ \t]+/', ' ', $rawHeaders) ?? '';

        if (1 === preg_match('~^Content-Type:[ \t]*multipart/report\b~im', $unfolded)) {
            return new InboundMessage($uid, null, null, [], null, [], $date, '', false, $size);
        }

        $automatic = 1 === preg_match('~^(?:Return-Path:[ \t]*<>|Auto-Submitted:(?![ \t]*no\b))~im', $unfolded);

        try {
            $headers = @imap_rfc822_parse_headers($rawHeaders);
        } catch (\ValueError) {
            $this->logFault($uid, $validity);

            return new InboundMessage($uid, null, null, [], null, [], $date, '', false, $size, fault: true);
        }

        $messageId = $this->id($headers->message_id ?? null);
        $inReplyTo = $this->id($headers->in_reply_to ?? null);
        $references = [];

        if (\is_string($headers->references ?? null) && 0 < preg_match_all('/<[^<>\s]{1,253}>/', $headers->references, $matches)) {
            $references = array_reverse(array_slice($matches[0], -19));
        }
        $from = 1 === preg_match_all('/^From:/im', $unfolded) && \is_array($headers->from ?? null) && 1 === \count($headers->from) ? $this->address($headers->from[0]) : null;
        $to = [];

        foreach (array_slice(\is_array($headers->to ?? null) ? $headers->to : [], 0, 20) as $recipient) {
            $address = $this->address($recipient);

            if (null !== $address) {
                $to[] = $address;
            }
        }
        $header = new InboundMessage($uid, $messageId, $inReplyTo, $references, $from, $to, $date, '', false, $size, textState: 'unreadable', automatic: $automatic);

        if (null === $from || ($scan instanceof InboundScan && !($scan->matches)($header, $scan->address))) {
            return $header;
        }

        $marker = $validity . ':' . $uid;

        if ($scan?->pending === $marker . ':2') {
            return $header;
        }

        if ($scan instanceof InboundScan) {
            $retry = $scan->pending === $marker || $scan->pending === $marker . ':1';
            ($scan->checkpoint)($marker . ($retry ? ':2' : ':1'));
        }

        try {
            $structure = @imap_fetchstructure($stream, $uid, FT_UID);

            if (false === $structure) {
                throw new \RuntimeException('Missing structure.');
            }
            $parts = new InboundParts($size, static fn (string $number): string|false => hrtime(true) >= $deadline ? false : ('' === $number
                ? @imap_body($stream, $uid, FT_UID|FT_PEEK)
                : @imap_fetchbody($stream, $uid, $number, FT_UID|FT_PEEK)));
            [$text, $files, $total, $state] = $parts->read($structure);
        } catch (\Throwable) {
            [$text, $files, $total, $state] = ['', [], 0, 'unreadable'];
        }

        if (hrtime(true) >= $deadline || ('complete' !== $state && !$this->connected($stream))) {
            return null;
        }

        if ($scan instanceof InboundScan) {
            ($scan->checkpoint)($scan->pending);
        }

        return new InboundMessage($uid, $messageId, $inReplyTo, $references, $from, $to, $date, $text, $total > 0, $size, 'unreadable' === $state, $files, $total, $state, automatic: $automatic);
    }

    private function connected(\IMAP\Connection $stream): bool
    {
        try {
            return @imap_ping($stream);
        } catch (\Error) {
            return false;
        }
    }

    private function logFault(int $uid, int $validity): void
    {
        $this->logger->warning('Unreadable incoming mail header.', ['uid' => $uid, 'validity' => $validity]);
    }

    /** Scan past arbitrary transit headers. Bound each retained field including folded lines. */
    private function selectedHeaders(string $raw): string
    {
        $fields = [];
        $name = null;
        $length = \strlen($raw);

        for ($offset = 0; $offset < $length; $offset = $end + 1) {
            $end = strpos($raw, "\n", $offset);
            $end = false === $end ? $length : $end;
            $line = rtrim(substr($raw, $offset, min(32769, $end - $offset)), "\r");

            if ('' === $line) {
                break;
            }

            if (' ' !== $line[0] && "\t" !== $line[0]) {
                $name = null;

                if (1 !== preg_match('/^(From|To|Message-ID|In-Reply-To|References|Content-Type|Return-Path|Auto-Submitted):/i', $line, $match)) {
                    continue;
                }
                $name = strtolower($match[1]);

                if (isset($fields[$name])) {
                    if ('from' === $name) {
                        $fields[$name] = '';
                    }
                    $name = null;

                    continue;
                }
                $fields[$name] = '';
            }

            if (null !== $name) {
                if (\strlen($fields[$name]) + \strlen($line) > 32768 || str_contains($line, "\0")) {
                    $fields[$name] = '';
                    $name = null;

                    continue;
                }
                $fields[$name] .= $line . "\r\n";
            }
        }

        return implode('', $fields);
    }

    private function id(mixed $candidate): ?string
    {
        if (!\is_string($candidate) || \strlen($candidate) > 255 || 1 !== preg_match('/^<[^<>\x00-\x20\x7f]+>$/D', trim($candidate))) {
            return null;
        }

        return trim($candidate);
    }

    private function address(mixed $candidate): ?string
    {
        if (!\is_object($candidate) || !\is_string($candidate->mailbox ?? null) || !\is_string($candidate->host ?? null)) {
            return null;
        }
        $address = strtolower($candidate->mailbox . '@' . $candidate->host);

        return MailConfiguration::isAddress($address) ? $address : null;
    }

}
