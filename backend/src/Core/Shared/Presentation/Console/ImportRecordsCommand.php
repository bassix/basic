<?php

declare(strict_types=1);

namespace App\Core\Shared\Presentation\Console;

use App\Core\Shared\Application\Records\ImportRecords;
use App\Core\Shared\Application\Records\ImportUnconfirmed;
use App\Core\Shared\Application\Records\RecordsRefused;
use Symfony\Component\Console\Attribute\Argument;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Attribute\Option;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Output\OutputInterface;
use Symfony\Component\Console\Style\SymfonyStyle;

#[AsCommand(name: 'app:records:import', description: 'Bring the records of app:records:export into a freshly rebuilt site, before the workers start (docs/records-carry-over.md).')]
final readonly class ImportRecordsCommand
{
    public function __construct(private ImportRecords $import)
    {
    }

    public function __invoke(
        SymfonyStyle $io,
        #[Argument('The record file.')]
        string $file,
        #[Option('Do everything and roll it back: real counts, nothing stays.')]
        bool $dryRun = false,
        #[Option('Delete the record file that was read, after a complete import.')]
        bool $deleteFile = false,
    ): int {
        // The operator may name the file through a link. From here on only this path counts, also when the link changes.
        $file = $this->import->resolve($file);
        $io->writeln('Record file: ' . $file, OutputInterface::OUTPUT_PLAIN);
        $kept = $deleteFile ? ['The record file was not deleted: ' . $file] : [];

        try {
            $report = $this->import->import($file, $dryRun, $deleteFile);
        } catch (RecordsRefused $refused) {
            $io->writeln([...explode("\n", $refused->getMessage()), ...$kept], OutputInterface::OUTPUT_PLAIN);
            $io->error('Nothing was imported.');

            return Command::FAILURE;
        } catch (ImportUnconfirmed $open) {
            $io->writeln([...explode("\n", $open->getMessage()), ...$kept], OutputInterface::OUTPUT_PLAIN);
            $io->error('It is not known whether the records are in.');

            return Command::FAILURE;
        }

        if (null !== $report->origin) {
            $io->writeln(\sprintf('Record file of release %s, written %s.', $report->origin['release'], $report->origin['createdAt']), OutputInterface::OUTPUT_PLAIN);
        }
        RecordReportOutput::tables($io, $report, true);
        RecordReportOutput::notes($io, $report);
        RecordReportOutput::missing($io, $report);

        if ($report->forgotten > 0) {
            $io->writeln(\sprintf('Customers erased again, because the account log of this installation names them: %d', $report->forgotten));
        }

        if ($dryRun) {
            $io->writeln(['Dry run: everything was rolled back.', ...$kept], OutputInterface::OUTPUT_PLAIN);

            return Command::SUCCESS;
        }

        foreach ($report->replayed as $log => $count) {
            $io->writeln(\sprintf('Erasure log %s replayed: %d erased again.', $log, $count));
        }

        if ([] !== $report->failedReplays) {
            $io->error('The records are complete, but an erasure log could not be replayed. Keep the workers stopped and run:');
            // Each on a line of its own without a frame: the operator copies it.
            $io->writeln([...array_map(static fn (string $command): string => 'php bin/console ' . $command, $report->failedReplays), ...$kept], OutputInterface::OUTPUT_PLAIN);

            return Command::FAILURE;
        }

        if ($deleteFile && !$report->deleted) {
            $io->writeln([...$kept, 'It cannot be removed, or it is no longer the file that was read. Look for that file: it holds personal data.'], OutputInterface::OUTPUT_PLAIN);
        }
        $io->success('Records imported. Compare the numbers with the output of the export, sign in, then start the workers.');

        if (!$deleteFile) {
            $io->writeln('The record file holds personal data. Delete it after the acceptance: ' . $file, OutputInterface::OUTPUT_PLAIN);
        }

        return Command::SUCCESS;
    }
}
