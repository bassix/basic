<?php

declare(strict_types=1);

namespace App\Core\Insights\Infrastructure;

use App\Core\Insights\Application\DailyVisitors;
use Psr\Cache\CacheItemPoolInterface;
use Symfony\Component\Cache\PruneableInterface;
use Symfony\Contracts\Cache\CacheInterface;
use Symfony\Contracts\Cache\ItemInterface;

/**
 * The daily salt and the pseudonyms seen today live in the cache pool `insights.dedupe` and nowhere else: not in the
 * database, not in a queue, a log or a backup. The salt is 32 random bytes per UTC day and, like every pseudonym, expires
 * at the end of that day.
 *
 * A filesystem pool deletes an expired file only when its key is read again or the pool is pruned, and no key of a past day
 * is ever read again. So this class prunes `insights.dedupe` and the limiter pool every ten minutes (the first request of a
 * slot does it, whichever web container receives it: the pools are files of that container's own tmpfs, a worker could
 * not clean them). After midnight, no file with yesterday's salt or pseudonyms survives the first slot. A day holds at most
 * {@see self::SEEN_MAX} pseudonyms; later visitors are page views without a visitor count, so the tmpfs cannot be filled
 * by rotating addresses.
 */
final readonly class CacheDailyVisitors implements DailyVisitors
{
    /** Distinct pseudonyms recorded per day. */
    public const int SEEN_MAX = 20000;

    /** Seconds between two prunes of the pools. */
    private const int PRUNE_SECONDS = 600;

    /** @param iterable<object> $pools the pools to prune: the dedupe pool and the limiter pool */
    public function __construct(
        private CacheInterface $cache,
        private CacheItemPoolInterface $items,
        private iterable $pools,
    ) {
    }

    public function pseudonym(string $client, string $purpose, \DateTimeImmutable $now): string
    {
        $this->prune($now);
        $salt = $this->cache->get('salt-' . $now->format('Ymd'), static function (ItemInterface $item) use ($now): string {
            $item->expiresAfter(self::untilTomorrow($now));

            return bin2hex(random_bytes(32));
        });

        return hash_hmac('sha256', $this->network($client) . '|' . $purpose, $salt);
    }

    public function firstToday(string $pseudonym, \DateTimeImmutable $now): bool
    {
        $day = $now->format('Ymd');

        if ($this->items->getItem('seen-' . $day . '-' . $pseudonym)->isHit()) {
            return false;
        }
        $count = $this->items->getItem('count-' . $day);
        $total = $count->isHit() ? (int) $count->get() : 0;

        if ($total >= self::SEEN_MAX) {
            return false;
        }
        $seen = $this->items->getItem('seen-' . $day . '-' . $pseudonym)->set(true)->expiresAfter(self::untilTomorrow($now));
        $this->items->save($seen);
        // approximate under concurrency, which is all a cap needs
        $this->items->save($count->set($total + 1)->expiresAfter(self::untilTomorrow($now)));

        return true;
    }

    /** Deletes the expired files of the pools once per slot; a pool that cannot be pruned is skipped. */
    private function prune(\DateTimeImmutable $now): void
    {
        $this->cache->get('pruned-' . $now->format('YmdH') . intdiv((int) $now->format('i'), 10), function (ItemInterface $item): bool {
            $item->expiresAfter(self::PRUNE_SECONDS);

            foreach ($this->pools as $pool) {
                if ($pool instanceof PruneableInterface) {
                    $pool->prune();
                }
            }

            return true;
        });
    }

    /** IPv4 /24 and IPv6 /48 (R-34-02), an IPv4-mapped IPv6 address as its IPv4 address; anything that is not an address is truncated to nothing. */
    private function network(string $client): string
    {
        $packed = inet_pton($client);

        if (false === $packed) {
            return '';
        }

        if (16 === \strlen($packed) && str_starts_with($packed, str_repeat("\0", 10) . "\xff\xff")) {
            $packed = substr($packed, 12);
        }

        return bin2hex(4 === \strlen($packed) ? substr($packed, 0, 3) : substr($packed, 0, 6));
    }

    private static function untilTomorrow(\DateTimeImmutable $now): int
    {
        return max(1, $now->setTime(0, 0)->modify('+1 day')->getTimestamp() - $now->getTimestamp());
    }
}
