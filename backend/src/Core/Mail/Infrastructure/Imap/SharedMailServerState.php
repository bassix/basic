<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Imap;

use App\Core\Mail\Application\MailServerState;
use App\Core\Mail\Domain\MailAccount;
use App\Core\Shared\Application\Clock;
use Psr\Cache\CacheItemPoolInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/** Kept in var/share, the one cache that the worker writes and PHP-FPM reads. Changed access data start afresh. */
final readonly class SharedMailServerState implements MailServerState
{
    private const int PAUSE_SECONDS = 30;

    /** The worker asks every minute; after ten minutes without an attempt the finding is worth nothing. */
    private const int KNOWN_SECONDS = 600;

    public function __construct(#[Autowire(service: 'app.cache.scheduler')] private CacheItemPoolInterface $cache, private Clock $clock)
    {
    }

    public function silent(MailAccount $account): void
    {
        $this->cache->save($this->cache->getItem($this->key($account))->set($this->clock->now()->getTimestamp())->expiresAfter(self::KNOWN_SECONDS));
    }

    public function answered(MailAccount $account): void
    {
        if ($this->isSilent($account)) {
            $this->cache->deleteItem($this->key($account));
        }
    }

    public function pausing(MailAccount $account): bool
    {
        $since = $this->cache->getItem($this->key($account))->get();

        return \is_int($since) && $since + self::PAUSE_SECONDS > $this->clock->now()->getTimestamp();
    }

    public function isSilent(MailAccount $account): bool
    {
        return $this->cache->getItem($this->key($account))->isHit();
    }

    private function key(MailAccount $account): string
    {
        return 'mail.server.silent.' . hash('sha256', json_encode($account->imapConfiguration(), JSON_THROW_ON_ERROR));
    }
}
