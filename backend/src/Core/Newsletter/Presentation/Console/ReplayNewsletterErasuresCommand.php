<?php

declare(strict_types=1);

namespace App\Core\Newsletter\Presentation\Console;

use App\Core\Newsletter\Application\ReplayNewsletterErasures;
use Symfony\Component\Console\Attribute\Argument;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Output\OutputInterface;

/** Privacy duty after restore, independent of module state. */
#[AsCommand(name: 'app:newsletter:replay-erasures', description: 'Replay newsletter erasures and withdrawals before starting workers.', aliases: ['app:newsletter:replay-erasures-and-withdrawals'])]
final readonly class ReplayNewsletterErasuresCommand
{
    public function __construct(private ReplayNewsletterErasures $replay)
    {
    }

    public function __invoke(OutputInterface $output, #[Argument('The erasure ledger file (var/newsletter/erasures.jsonl) kept outside the database backup.')] string $ledger): int
    {
        try {
            $count = ($this->replay)($ledger);
        } catch (\RuntimeException) {
            $output->writeln('<error>The newsletter erasure replay failed; keep the workers stopped.</error>');

            return Command::FAILURE;
        }
        $output->writeln(\sprintf('%d subscribers erased again by the replay.', $count));

        return Command::SUCCESS;
    }
}
