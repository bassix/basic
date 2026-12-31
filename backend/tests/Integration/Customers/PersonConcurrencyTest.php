<?php

declare(strict_types=1);

namespace App\Tests\Integration\Customers;

use App\Tests\Support\CustomerNumberRegister;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\DriverManager;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Process\Process;

/**
 * R-31-01 under load (#2506, NEG-2): PHP processes with their own database connections, like php-fpm workers or hosts,
 * create one address in several spellings at the same instant. One wins; every loser gets the conflict of the address
 * lock or of the unique index, never a failure. The rows are committed outside the test transaction and removed
 * afterwards. CI runs this on SQLite, MariaDB and PostgreSQL.
 */
#[Group('serial')]
final class PersonConcurrencyTest extends KernelTestCase
{
    public function testSimultaneousCreatesOfOneAddressStoreOneCustomer(): void
    {
        self::bootKernel();
        $shared = DriverManager::getConnection(self::getContainer()->get(Connection::class)->getParams());
        self::assertSame(0, (int) $shared->fetchOne('SELECT COUNT(*) FROM customer'), 'The test database holds no committed customer.');

        try {
            $results = $this->hammer(['Race@Example.org', 'race@example.org', ' RACE@example.org ', 'race@EXAMPLE.org']);
            self::assertSame(['created', 'refused customer_exists', 'refused customer_exists', 'refused customer_exists'], $results);
            self::assertSame(['race@example.org'], $shared->fetchFirstColumn('SELECT p.email FROM customer c JOIN customer_person p ON p.customer_id = c.id AND p.id = c.main_person_id'));
            self::assertSame(1, (int) $shared->fetchOne('SELECT COUNT(*) FROM customer'), 'No customer of a loser is left without a person.');
        } finally {
            $shared->executeStatement('UPDATE customer SET main_person_id = NULL');

            foreach (['customer_person', 'customer', 'lock_keys'] as $table) {
                $shared->executeStatement('DELETE FROM ' . $table);
            }
            CustomerNumberRegister::forgetRetired($shared);
        }
    }

    public function testIndependentWritersIssueDifferentNumbers(): void
    {
        self::bootKernel();
        $shared = DriverManager::getConnection(self::getContainer()->get(Connection::class)->getParams());
        self::assertSame(0, (int) $shared->fetchOne('SELECT COUNT(*) FROM customer'));

        try {
            self::assertSame(array_fill(0, 4, 'created'), $this->hammer(['one@example.org', 'two@example.org', 'three@example.org', 'four@example.org']));
            $numbers = $shared->fetchFirstColumn("SELECT n.issued FROM customer c JOIN customer_number n ON n.origin = 'record' AND n.owner_id = c.id");
            self::assertCount(4, array_unique($numbers));

            foreach ($numbers as $number) {
                self::assertMatchesRegularExpression('/^[0-9]+$/', $number);
            }
        } finally {
            $shared->executeStatement('UPDATE customer SET main_person_id = NULL');

            foreach (['customer_person', 'customer', 'lock_keys'] as $table) {
                $shared->executeStatement('DELETE FROM ' . $table);
            }
            CustomerNumberRegister::forgetRetired($shared);
        }
    }

    /**
     * @param list<string> $addresses
     *
     * @return list<string> the sorted results of all processes
     */
    private function hammer(array $addresses): array
    {
        $projectDir = \dirname(__DIR__, 3);
        $start = (string) (microtime(true) + 3);
        $processes = [];

        foreach ($addresses as $address) {
            $process = new Process([\PHP_BINARY, $projectDir . '/tests/Support/person-hammer.php', $address, $start], $projectDir, timeout: 120);
            $process->start();
            $processes[] = $process;
        }
        $results = [];

        foreach ($processes as $process) {
            $process->wait();
            self::assertSame(0, $process->getExitCode(), $process->getErrorOutput() . $process->getOutput());
            $results[] = $process->getOutput();
        }
        sort($results);

        return $results;
    }
}
