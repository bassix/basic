<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

use App\Core\Shared\Application\IsolatedTransaction;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * The way every MailLeftovers goes through what it found: each entry in a transaction of its own. An entry that cannot be
 * cleaned stops no other one, today and on every later day, and the end says that something is left.
 */
final readonly class SweepLeftovers
{
    /** The isolation is made only when a clean-up runs: this service hangs on paths of ordinary requests too. */
    public function __construct(#[Autowire(lazy: true)] private IsolatedTransaction $isolated, private LoggerInterface $logger)
    {
    }

    /**
     * @param list<string>           $entries ids that name nobody: they go into the log when the entry stays
     * @param \Closure(string): void $clean
     *
     * @throws \RuntimeException when an entry is left; all others are done
     */
    public function each(string $what, array $entries, \Closure $clean): void
    {
        $left = 0;

        foreach ($entries as $entry) {
            $failure = $this->isolated->attempt(static function () use ($clean, $entry): void {
                $clean($entry);
            });

            if ($failure instanceof \Throwable) {
                ++$left;
                $this->logger->error('A mail record that may name a person could not be cleaned.', ['what' => $what, 'id' => $entry, 'error' => $failure::class]);
            }
        }

        if ($left > 0) {
            throw new \RuntimeException(\sprintf('%d of %d entries (%s) are left; the log names their ids.', $left, \count($entries), $what));
        }
    }
}
