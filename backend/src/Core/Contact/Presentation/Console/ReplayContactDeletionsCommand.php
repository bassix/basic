<?php

declare(strict_types=1);

namespace App\Core\Contact\Presentation\Console;

use App\Core\Contact\Application\ReplayContactDeletions;
use Symfony\Component\Console\Attribute\Argument;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Output\OutputInterface;

#[AsCommand(name: 'app:contact:replay-deletions', description: 'Replay a validated private contact deletion ledger before restarting workers after restore.')]
final readonly class ReplayContactDeletionsCommand
{
    public function __construct(private ReplayContactDeletions $replay)
    {
    }

    public function __invoke(OutputInterface $output, #[Argument('Private deletion ledger file from the latest operator backup.')] string $ledger): int
    {
        try {
            $count = ($this->replay)($ledger);
        } catch (\RuntimeException) {
            $output->writeln('<error>Contact deletion replay failed; workers must remain stopped.</error>');

            return Command::FAILURE;
        }
        $output->writeln(sprintf('%d contact requests removed by deletion replay.', $count));

        return Command::SUCCESS;
    }
}
