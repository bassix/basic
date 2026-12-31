<?php

declare(strict_types=1);

/*
 * One competing process of the release concurrency test (ParallelReleaseTest): boots the application kernel on its own
 * database connection like a php-fpm worker, waits for the common start instant and releases the given contact request
 * through the use case. Prints `released`, `refused` or the class of any other failure. Arguments: the request ID and
 * the start instant (Unix seconds with fractions).
 */

use App\Core\Contact\Application\ContactStatusRefused;
use App\Core\Contact\Application\ReleaseContactRequest;
use App\Kernel;
use Symfony\Component\Dotenv\Dotenv;

require dirname(__DIR__, 2) . '/vendor/autoload.php';

new Dotenv()->bootEnv(dirname(__DIR__, 2) . '/.env');

$kernel = new Kernel('test', true);
$kernel->boot();
$release = $kernel->getContainer()->get('test.service_container')->get(ReleaseContactRequest::class);
assert($release instanceof ReleaseContactRequest);
$wait = (float) ($argv[2] ?? 0) - microtime(true);

if ($wait > 0) {
    usleep((int) ($wait * 1_000_000));
}

try {
    $release($argv[1] ?? '');
    echo 'released';
} catch (ContactStatusRefused) {
    echo 'refused';
} catch (Throwable $failure) {
    echo $failure::class;
}
