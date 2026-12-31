<?php

declare(strict_types=1);

/*
 * One competing process of PersonConcurrencyTest: boots the application kernel on its own database connection like a
 * php-fpm worker, waits for the common start instant and creates a customer of the person model with the given
 * address, as staff do. Prints `created`, `refused` with the rejection code (`refused customer_exists`), or the class
 * of any other failure. Arguments: the address, then the start instant (Unix seconds with fractions).
 */

use App\Core\Customers\Application\Person\ManagePeople;
use App\Core\Shared\Application\Rejected;
use App\Kernel;
use Symfony\Component\Dotenv\Dotenv;

require dirname(__DIR__, 2) . '/vendor/autoload.php';

new Dotenv()->bootEnv(dirname(__DIR__, 2) . '/.env');

$kernel = new Kernel('test', true);
$kernel->boot();
$people = $kernel->getContainer()->get('test.service_container')->get(ManagePeople::class);
assert($people instanceof ManagePeople);
[, $address, $start] = ($argv ?? []) + [null, '', '0'];
$wait = (float) $start - microtime(true);

if ($wait > 0) {
    usleep((int) ($wait * 1_000_000));
}

try {
    $people->create('01890000-0000-7000-8000-0000000eee09', ['mainPerson' => ['email' => $address]]);
    echo 'created';
} catch (Rejected $rejected) {
    echo 'refused ' . $rejected->reason->value;
} catch (Throwable $failure) {
    echo $failure::class;
}
