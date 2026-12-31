<?php

declare(strict_types=1);

namespace App\Core\Shared\Presentation\Console;

use App\Core\Shared\Application\Recovery\RecoverRestore;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Attribute\Option;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Output\OutputInterface;

#[AsCommand(name: 'app:restore:finish', description: 'Recover erasures after an interrupted restore on a reopened site. Stop traffic and workers first.')]
final readonly class FinishRestoreCommand
{
    public function __construct(private RecoverRestore $restore)
    {
    }

    /** @param list<string> $reconciled */
    public function __invoke(
        OutputInterface $output,
        #[Option('Confirm that you checked this journal against the stopped source and staged all missing erasures. Repeat for each journal.')]
        array $reconciled = [],
    ): int {
        try {
            $this->restore->recover(static function (string $message) use ($output): void {
                $output->writeln($message, OutputInterface::OUTPUT_PLAIN);
            }, $reconciled);

            return Command::SUCCESS;
        } catch (\Throwable) {
            $output->writeln('<error>Recovery stopped. Keep traffic and workers stopped, check the named step and retry.</error>');

            return Command::FAILURE;
        }
    }
}
