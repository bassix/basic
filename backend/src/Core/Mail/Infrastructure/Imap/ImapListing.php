<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Imap;

use Psr\Cache\CacheItemPoolInterface;
use Psr\Log\LoggerInterface;

final readonly class ImapListing
{
    public function __construct(private CacheItemPoolInterface $cache, private LoggerInterface $logger)
    {
    }

    /** @return array<int,object> */
    public function rows(\IMAP\Connection $stream, int $start, int $end, string $source, int $validity): array
    {
        imap_errors();
        $rows = @imap_fetch_overview($stream, $start . ':' . $end, FT_UID);
        $errors = imap_errors();

        if (false === $rows || !@imap_ping($stream)) {
            throw new \RuntimeException('Mailbox listing failed.');
        }

        return $this->checked($stream, $rows, $start, $end, $source, $validity, false !== $errors);
    }

    /**
     * @param array<int,object> $rows
     *
     * @return array<int,object>
     */
    private function checked(\IMAP\Connection $stream, array $rows, int $start, int $end, string $source, int $validity, bool $warning): array
    {
        // A refused listing is empty and leaves an error. With one mail waiting it would look like a single omission.
        if ($warning && [] === $rows) {
            throw new \RuntimeException('Mailbox listing failed.');
        }
        $count = @imap_num_msg($stream);

        if (false === $count) {
            throw new \RuntimeException('Mailbox count failed.');
        }
        // Sequence numbers are contiguous even when UIDs have gaps from expunged mail.
        $first = $this->lowerBound($stream, $start, $count);
        $after = $this->lowerBound($stream, $end + 1, $count);
        $uids = [];

        foreach ($rows as $row) {
            $uid = (int) ($row->uid ?? 0);

            if ($uid < $start || $uid > $end || isset($uids[$uid])) {
                throw new \RuntimeException('Invalid mailbox listing.');
            }
            $uids[$uid] = true;
        }

        if ($after - $first === \count($uids) && @imap_ping($stream)) {
            return $rows;
        }

        // Only a single, independently confirmed omission can be passed.
        if ($after - $first !== \count($uids) + 1) {
            throw new \RuntimeException('Incomplete mailbox listing.');
        }
        $missing = null;

        for ($index = $first; $index < $after; ++$index) {
            $uid = @imap_uid($stream, $index);

            if (false === $uid || $uid < $start || $uid > $end) {
                throw new \RuntimeException('Mailbox UID check failed.');
            }

            if (isset($uids[$uid])) {
                unset($uids[$uid]);
            } elseif (null === $missing) {
                $missing = $uid;
            } else {
                throw new \RuntimeException('Unstable mailbox listing.');
            }
        }

        if (null === $missing || [] !== $uids || !@imap_ping($stream) || $count !== @imap_num_msg($stream)) {
            throw new \RuntimeException('Unstable mailbox listing.');
        }
        $item = $this->cache->getItem(hash('sha256', $source . ':' . $validity . ':' . $missing));
        $attempt = (int) $item->get() + 1;
        $this->cache->save($item->set($attempt)->expiresAfter(86400));

        if ($attempt < 3) {
            throw new \RuntimeException('Missing mailbox entry.');
        }
        $this->logger->warning('Unreadable mailbox entry.', ['uid' => $missing, 'validity' => $validity]);
        $rows[] = (object) ['uid' => $missing, 'unlisted' => true];

        return $rows;
    }

    private function lowerBound(\IMAP\Connection $stream, int $target, int $count): int
    {
        $low = 1;
        $high = $count + 1;

        while ($low < $high) {
            $mid = intdiv($low + $high, 2);
            $uid = @imap_uid($stream, $mid);

            if (false === $uid || $uid < 1) {
                throw new \RuntimeException('Mailbox UID check failed.');
            }

            if ($uid < $target) {
                $low = $mid + 1;
            } else {
                $high = $mid;
            }
        }

        return $low;
    }
}
