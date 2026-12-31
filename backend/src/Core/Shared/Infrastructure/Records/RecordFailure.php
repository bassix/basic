<?php

declare(strict_types=1);

namespace App\Core\Shared\Infrastructure\Records;

use App\Core\Shared\Application\Records\ImportUnconfirmed;
use App\Core\Shared\Application\Records\RecordReport;
use App\Core\Shared\Application\Records\RecordsRefused;
use Doctrine\DBAL\Driver\Exception as DriverError;
use Psr\Log\LoggerInterface;

/**
 * Turns any error of an export or an import into a refusal that says where it happened: table, number of the row and SQLSTATE.
 * The text of a database error can hold an address, so it never gets out.
 */
final readonly class RecordFailure
{
    /** @param list<string> $replays the commands that an operator runs when the records are in */
    public static function unconfirmed(\Throwable $error, RecordReport $report, string $event, array $replays, LoggerInterface $log): ImportUnconfirmed
    {
        $state = $error instanceof DriverError ? $error->getSQLState() : null;
        $log->error('Records not confirmed.', ['event' => $event, 'result' => 'unknown', 'place' => $report->place, 'sqlState' => $state, 'error' => new \ReflectionClass($error)->getShortName()]);

        return new ImportUnconfirmed(\sprintf('The database did not confirm the commit%s. All records are in, or none. No private file was removed.', null === $state ? '' : ' (SQLSTATE ' . $state . ')')
            . "\nImport the same file again. If it goes through, everything is done. If it says that this installation already holds records, they are all in: then run these commands before you start a worker."
            . implode('', array_map(static fn (string $command): string => "\nphp bin/console " . $command, $replays)), previous: $error);
    }

    public static function of(\Throwable $error, RecordReport $report, string $event, string $what, LoggerInterface $log): RecordsRefused
    {
        if ($error instanceof RecordsRefused) {
            $log->warning('Records refused.', ['event' => $event, 'result' => 'refused', 'place' => $report->place]);

            return $error;
        }
        $state = $error instanceof DriverError ? $error->getSQLState() : null;
        $kind = new \ReflectionClass($error)->getShortName();
        $log->error('Records failed.', ['event' => $event, 'result' => 'failure', 'place' => $report->place, 'sqlState' => $state, 'error' => $kind]);

        return new RecordsRefused(\sprintf('The %s stopped at %s (%s%s).', $what, $report->place, null === $state ? '' : 'SQLSTATE ' . $state . ', ', $kind), previous: $error);
    }
}
