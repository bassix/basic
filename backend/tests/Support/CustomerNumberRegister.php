<?php

declare(strict_types=1);

namespace App\Tests\Support;

use Doctrine\DBAL\Connection;

/** The register keeps the number of a customer that is gone, so a test with real commits has to take its numbers away. */
final class CustomerNumberRegister
{
    /** Only the numbers without an owner. */
    public static function forgetRetired(Connection $db): void
    {
        $db->executeStatement('DELETE FROM customer_number WHERE origin IS NULL');
    }

    /** As in a new installation. */
    public static function clear(Connection $db): void
    {
        $db->executeStatement('DELETE FROM customer_number_change');
        $db->executeStatement('DELETE FROM customer_number');
        $db->executeStatement('UPDATE customer_number_counter SET last_value = 10000');
    }
}
