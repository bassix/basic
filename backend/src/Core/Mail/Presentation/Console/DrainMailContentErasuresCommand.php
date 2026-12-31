<?php

declare(strict_types=1);

namespace App\Core\Mail\Presentation\Console;

use App\Core\Mail\Application\DrainMailContentErasures;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Output\OutputInterface;

/** Restore preflight: workers stay stopped until committed file erasures are acknowledged. */
#[AsCommand(name: 'app:mail:drain-erasures', description: 'Drain committed private mail content erasure jobs before workers resume.')]
final readonly class DrainMailContentErasuresCommand
{
    public function __construct(private DrainMailContentErasures $cleaner)
    {
    }

    public function __invoke(OutputInterface $output): int
    {
        try {
            $count = $this->cleaner->drainAll();
        } catch (\Throwable) {
            $output->writeln('<error>Mail content erasure is incomplete; keep workers stopped and retry.</error>');

            return Command::FAILURE;
        }
        $output->writeln(\sprintf('Mail content erasures completed: %d.', $count));

        return Command::SUCCESS;
    }
}
