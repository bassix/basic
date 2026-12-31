<?php

declare(strict_types=1);

namespace App\Core\Contact\Presentation\Console;

use App\Core\Contact\Application\ReconcileContactDeletions;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Attribute\Option;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Output\OutputInterface;

#[AsCommand(name: 'app:contact:reconcile-deletions', description: 'Resolve interrupted deletion outcomes against the original live database before backup or restore.')]
final readonly class ReconcileContactDeletionsCommand
{
    public function __construct(private ReconcileContactDeletions $reconcile)
    {
    }

    public function __invoke(
        OutputInterface $output,
        #[Option('Report aborted enquiry deletions when restoring from the archive alone')]
        bool $archiveOnly = false,
    ): int {
        try {
            ['count' => $count, 'aborted' => $aborted] = ($this->reconcile)();
        } catch (\RuntimeException) {
            $output->writeln('<error>Contact deletion journal reconciliation failed; the original database is required.</error>');

            return Command::FAILURE;
        }
        $output->writeln(sprintf('%d contact deletion outcomes reconciled.', $count));

        if ($archiveOnly) {
            $output->writeln(sprintf('Aborted contact deletions: %d', count($aborted)));

            if ([] !== $aborted) {
                $output->writeln($aborted);
                $output->writeln('As an administrator, open each enquiry at contact/requests/{id} in the admin area, move it to Trash if needed and confirm Delete permanently in Trash.');
            }
        }

        return Command::SUCCESS;
    }
}
