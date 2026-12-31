<?php

declare(strict_types=1);

namespace App\Core\Shared\Presentation\Console;

use App\Core\Shared\Application\Records\ExportRecords;
use App\Core\Shared\Application\Records\RecordsRefused;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Attribute\Option;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Output\OutputInterface;
use Symfony\Component\Console\Style\SymfonyStyle;

/** Only somebody with a shell in the PHP container reaches it: there is no route and no button (#2600). */
#[AsCommand(name: 'app:records:export', description: 'Write the records of this site into one encrypted file before it is rebuilt (docs/records-carry-over.md).')]
final readonly class ExportRecordsCommand
{
    public function __construct(private ExportRecords $export)
    {
    }

    /** @param list<string> $accept */
    public function __invoke(
        SymfonyStyle $io,
        #[Option('Count only: what travels, what stays behind and what stands against an export.')]
        bool $dryRun = false,
        #[Option('Go on although the named obstacle loses something, for example --accept=waiting-mail.')]
        array $accept = [],
    ): int {
        try {
            $report = $this->export->export($dryRun, array_values($accept));
        } catch (RecordsRefused $refused) {
            $io->writeln(explode("\n", $refused->getMessage()), OutputInterface::OUTPUT_PLAIN);
            $io->error('No file was written.');

            return Command::FAILURE;
        }
        RecordReportOutput::tables($io, $report, false);
        RecordReportOutput::filtered($io, $report);

        foreach ($report->left as $left) {
            $io->writeln(\sprintf('Not carried over: %d × %s (%s)', $left['count'], $left['table'], $left['reason']));
        }

        foreach ($report->accepted as $accepted) {
            $io->writeln($accepted->acceptedLines(), OutputInterface::OUTPUT_PLAIN);
        }

        foreach ($report->hints as $hint) {
            $io->writeln('After the import: ' . $hint);
        }

        $path = $report->path;

        if (null === $path) {
            foreach ($this->export->obstacles() as $obstacle) {
                $io->writeln('Before the export: ' . implode("\n", $obstacle->lines()), OutputInterface::OUTPUT_PLAIN);
            }
            $io->writeln('Dry run: nothing was written.');

            return Command::SUCCESS;
        }
        RecordReportOutput::missing($io, $report);
        $io->success('Records written. The import needs this path:');
        // On a line of its own without a frame: the operator copies it.
        $io->writeln($path, OutputInterface::OUTPUT_PLAIN);
        $io->newLine();
        $io->writeln('The file holds personal data. It opens only with the SECRETS_KEY of this installation. Delete it after the acceptance of the new site.');

        return Command::SUCCESS;
    }
}
