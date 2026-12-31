<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Console;

use App\Core\Identity\Application\ReplayAccountErasures;
use Symfony\Component\Console\Attribute\Argument;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Output\OutputInterface;

/** Recovery is a privacy duty even with the customer module off. */
#[AsCommand(name: 'app:account:replay-erasures', description: 'Replay the private erasure ledger; after a restore, before traffic and workers resume.')]
final readonly class ReplayAccountErasuresCommand
{
    public function __construct(private ReplayAccountErasures $replay)
    {
    }

    public function __invoke(OutputInterface $output, #[Argument('The private live account erasure ledger.')] string $ledger): int
    {
        try {
            $count = ($this->replay)($ledger);
        } catch (\RuntimeException) {
            $output->writeln('<error>Account erasure replay failed: records are left. Repeat it after the repair. After a restore, keep traffic and workers stopped until it succeeds.</error>');

            return Command::FAILURE;
        }
        $output->writeln(sprintf('%d accounts erased again.', $count));

        return Command::SUCCESS;
    }
}
