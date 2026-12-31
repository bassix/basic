<?php

declare(strict_types=1);

namespace App\Core\Shared\Presentation\Console;

use App\Core\Shared\Application\Records\RecordReport;
use Symfony\Component\Console\Output\OutputInterface;
use Symfony\Component\Console\Style\SymfonyStyle;

/** Counts, names of tables and files, addresses and keys. The one value of a record is a name that would be lost otherwise. */
final class RecordReportOutput
{
    public static function tables(SymfonyStyle $io, RecordReport $report, bool $import): void
    {
        $rows = [];

        foreach ($report->tables as $table => $counts) {
            if (!$counts['helper']) {
                $rows[] = $import ? [$counts['kind'], $table, $counts['read'], $counts['written']] : [$counts['kind'], $table, $counts['read']];
            }
        }

        foreach ($report->files as $store => $files) {
            $rows[] = $import ? ['Files', $store, $files['read'], $files['written']] : ['Files', $store, $files['read']];
        }
        // Fixed reading order for the comparison of both outputs.
        usort($rows, static fn (array $a, array $b): int => [$a[0], $a[1]] <=> [$b[0], $b[1]]);
        $io->table($import ? ['Kind', 'Table', 'In the file', 'Written'] : ['Kind', 'Table', 'Rows'], $rows);
    }

    /** Tables where the file has other rows than the database, by rule. Whatever is not listed here was copied row by row. */
    public static function filtered(SymfonyStyle $io, RecordReport $report): void
    {
        $rows = [];

        foreach ($report->filtered as $row) {
            if (0 !== $row['database'] || 0 !== $row['file']) {
                $rows[] = [$row['table'], $row['database'], $row['file'], $row['reason']];
            }
        }

        if ([] !== $rows) {
            $io->table(['Table', 'In the database', 'In the file', 'Why they can differ'], $rows);
        }
    }

    public static function missing(SymfonyStyle $io, RecordReport $report): void
    {
        $missing = $report->missingFiles();

        if ([] === $missing) {
            return;
        }
        $io->writeln('Private files that were missing at the export, so their rows have none: ' . \count($missing));

        foreach ($missing as $file) {
            $io->writeln('  ' . $file, OutputInterface::OUTPUT_PLAIN);
        }
    }

    public static function notes(SymfonyStyle $io, RecordReport $report): void
    {
        foreach ($report->notes as $message => $note) {
            $io->writeln($message . ': ' . $note['count']);

            foreach ($note['items'] as $item) {
                // A name can hold anything; a control character would reach the terminal.
                $io->writeln('  ' . preg_replace('/\p{C}+/u', ' ', $item), OutputInterface::OUTPUT_RAW);
            }
        }
    }
}
