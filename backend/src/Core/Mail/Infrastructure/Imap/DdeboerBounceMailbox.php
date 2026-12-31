<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Imap;

use App\Core\Mail\Application\BounceBatch;
use App\Core\Mail\Application\BounceMailbox;
use App\Core\Mail\Application\DsnParser;
use App\Core\Mail\Domain\MailAccount;
use Ddeboer\Imap\ConnectionInterface;

/** Bounded, read-only scan of the bounce mailbox (INBOX): `FT_PEEK`, no flag change, no deletion (R-33-30). Messages above the size cap are skipped, not truncated. */
final readonly class DdeboerBounceMailbox implements BounceMailbox
{
    private const int UID_WINDOW = 1000;
    private const string FOLDER = 'INBOX';

    public function __construct(private ImapConnection $connection, private ImapListing $listing)
    {
    }

    public function read(MailAccount $account, ?int $cursorUidValidity, int $afterUid, int $limit): BounceBatch
    {
        if ($limit < 1 || $limit > 100 || $afterUid < 0 || (null !== $cursorUidValidity && $cursorUidValidity < 1)) {
            throw new \InvalidArgumentException('Invalid bounce mailbox cursor.');
        }

        return $this->connection->with($account, function (ConnectionInterface $connection) use ($account, $cursorUidValidity, $afterUid, $limit): BounceBatch {
            $mailbox = $connection->getMailbox(self::FOLDER);
            $stream = $connection->getResource()->getStream();

            if (!@imap_reopen($stream, $mailbox->getFullEncodedName())) {
                throw new \RuntimeException('Bounce mailbox is unavailable.');
            }
            $status = @imap_status($stream, $mailbox->getFullEncodedName(), SA_UIDVALIDITY|SA_UIDNEXT);

            if (false === $status || ($status->uidvalidity ?? 0) < 1 || ($status->uidnext ?? 0) < 1) {
                throw new \RuntimeException('Bounce mailbox cursor is unavailable.');
            }
            $uidValidity = (int) $status->uidvalidity;
            $reset = null !== $cursorUidValidity && $cursorUidValidity !== $uidValidity;
            $start = ($reset ? 0 : $afterUid) + 1;
            $last = (int) $status->uidnext - 1;

            if ($start > $last) {
                return new BounceBatch($uidValidity, [], $last, false, $reset);
            }
            $end = min($last, $start + self::UID_WINDOW - 1);
            $config = $account->imapConfiguration();
            $source = hash('sha256', json_encode([$config['host'], $config['port'], $config['encryption'], $config['username']], JSON_THROW_ON_ERROR));
            $overview = $this->listing->rows($stream, $start, $end, 'bounce:' . $source, $uidValidity);
            $rows = $overview;
            usort($rows, static fn (object $a, object $b): int => ((int) ($a->uid ?? 0)) <=> ((int) ($b->uid ?? 0)));
            $messages = [];
            $unreadable = 0;
            $highest = $end;

            foreach ($rows as $row) {
                $uid = (int) ($row->uid ?? 0);

                if ($uid < $start || $uid > $end) {
                    continue;
                }

                if (\count($messages) >= $limit) {
                    break;
                }
                $highest = $uid;

                if ($row->unlisted ?? false) {
                    ++$unreadable;

                    continue;
                }
                $head = (int) ($row->size ?? 0) <= DsnParser::MAX_BYTES ? @imap_fetchheader($stream, $uid, FT_UID) : false;
                $body = \is_string($head) ? @imap_body($stream, $uid, FT_UID|FT_PEEK) : false;

                if (\is_string($head) && \is_string($body) && \strlen($head) + \strlen($body) <= DsnParser::MAX_BYTES) {
                    $messages[$uid] = $head . "\r\n" . $body;
                }
            }

            if (!@imap_ping($stream)) {
                throw new \RuntimeException('Lost bounce mailbox connection.');
            }

            return new BounceBatch($uidValidity, $messages, $highest, $highest < $last, $reset, $unreadable);
        });
    }
}
