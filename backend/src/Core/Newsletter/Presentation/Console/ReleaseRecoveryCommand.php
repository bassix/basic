<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Presentation\Console;

use App\Core\Newsletter\Application\NewsletterErasureLedger;
use App\Core\Newsletter\Application\NewsletterHolds;
use App\Core\Newsletter\Application\ReplayNewsletterErasures;
use App\Core\Shared\Application\Clock;
use Psr\Log\LoggerInterface;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Attribute\Option;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Output\OutputInterface;

#[AsCommand(name: 'app:newsletter:release-recovery', description: 'Replay the verified journals or accept an explicit gap in withdrawal history.')]
final readonly class ReleaseRecoveryCommand
{
    public function __construct(
        private NewsletterHolds $holds,
        private NewsletterErasureLedger $ledger,
        private ReplayNewsletterErasures $replay,
        private Clock $clock,
        private LoggerInterface $securityLogger,
    ) {
    }

    public function __invoke(
        OutputInterface $output,
        #[Option('Trusted SHA-256 of installed erasures followed by withdrawals.')]
        ?string $sha256 = null,
        #[Option('First day of unknown withdrawals (YYYY-MM-DD, UTC).')]
        ?string $since = null,
        #[Option('Reason for accepting unknown withdrawals, without personal data.')]
        ?string $reason = null,
    ): int {
        $now = $this->clock->now();

        if (!$this->holds->recoveryHeld()) {
            $output->writeln('No recovery hold.');

            return Command::FAILURE;
        }

        if (null !== $sha256 && null === $since && null === $reason) {
            // Validate private regular files before opening them for hashing.
            $path = $this->ledger->livePath();
            $this->replay->validate($path);

            if (!is_file($this->ledger->withdrawalPath()) || !$this->matches($sha256)) {
                $output->writeln('The digest does not match the installed journals. The recovery hold remains.');

                return Command::FAILURE;
            }
            ($this->replay)($path);

            if (!$this->matches($sha256)) {
                $output->writeln('The digest does not match the installed journals. The recovery hold remains.');

                return Command::FAILURE;
            }
        } elseif (null !== $sha256 || null === $reason || '' === trim($reason) || strlen($reason) > 500
            || 0 !== preg_match('/\p{C}/u', $reason) || null === $since || 1 !== preg_match('/^\d{4}-\d\d-\d\d$/D', $since)
            || !checkdate((int) substr($since, 5, 2), (int) substr($since, 8), (int) substr($since, 0, 4))
            || $since > $now->setTimezone(new \DateTimeZone('UTC'))->format('Y-m-d')) {
            $output->writeln('Supply --sha256 or both --since=YYYY-MM-DD and --reason.');

            return Command::INVALID;
        }

        $this->securityLogger->warning('Newsletter recovery release authorised.', [
            'event'  => 'newsletter_recovery_release',
            'since'  => $since,
            'reason' => $reason,
            'sha256' => $sha256,
        ]);
        $this->holds->setRecoveryHold(false, $now, $since, $reason);

        return Command::SUCCESS;
    }

    /** @phpstan-impure The installed files may change during replay. */
    private function matches(string $digest): bool
    {
        $hash = hash_init('sha256');

        return hash_update_file($hash, $this->ledger->livePath())
            && hash_update_file($hash, $this->ledger->withdrawalPath())
            && hash_final($hash) === $digest;
    }
}
