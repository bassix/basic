<?php

declare(strict_types=1);

/*
 * One actor of CustomerChangeRaceTest, as a process of its own with its own kernel and database connection, like a
 * php-fpm worker. Arguments: the role, then the directory of the gate files.
 *
 *   change    A browser signs in as the customer, leaves the value of its session cookie in `cookie`, asks for a new
 *             password and stops at the gate named in `gate`: `hash` is under the customer lock before the write,
 *             `changed` is after the write and before the session is renewed. There it writes `reached` and waits
 *             for `go`. Then the request finishes and the browser asks for its own details with the cookies the
 *             answers left. Prints the status of the change and of the details, for example `204 401`.
 *   sign-out  The same browser in a request of its own: `POST /api/customer/logout` with the cookie in `cookie`.
 *             Prints `signed out` and the status.
 *   end       Staff end all sessions of the customer whose id is in `customer`. Prints the outcome.
 */

use App\Core\CustomerAccount\Application\EndCustomerSessions;
use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\PersonId;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Shared\Application\FormTokens;
use App\Tests\Support\PersonKernel;
use App\Tests\Support\SpyPasswordHasher;
use Monolog\Logger;
use Monolog\LogRecord;
use Symfony\Component\BrowserKit\Cookie;
use Symfony\Component\Dotenv\Dotenv;

require dirname(__DIR__, 2) . '/vendor/autoload.php';

new Dotenv()->bootEnv(dirname(__DIR__, 2) . '/.env');

const SESSION = '__Host-bx_customer';
const HEADERS = ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'];

[, $role, $dir] = ($argv ?? []) + [null, '', ''];
$kernel = new PersonKernel('test', true);
$kernel->boot();
$container = $kernel->getContainer()->get('test.service_container');

if ('end' === $role) {
    [$customer, $person] = explode(' ', trim((string) file_get_contents($dir . '/customer')));
    echo $container->get(EndCustomerSessions::class)('staff-member', new CustomerId($customer), new PersonId($person));

    exit(0);
}
// The test hasher: the account of the test stores its format, and it can stop where a real hash takes its time.
$hasher = new SpyPasswordHasher();
$container->set(PasswordHasher::class, $hasher);
$client = $container->get('test.api_platform.client');
$client->setDefaultOptions(['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
$client->disableReboot();
$jar = $client->getKernelBrowser()->getCookieJar();
$post = static fn (string $path, array $body): int => $client->request('POST', $path, ['headers' => HEADERS, 'body' => json_encode((object) $body, \JSON_THROW_ON_ERROR)])->getStatusCode();

if ('sign-out' === $role) {
    $jar->set(new Cookie(SESSION, trim((string) file_get_contents($dir . '/cookie')), null, '/', 'localhost', true));
    echo 'signed out ' . $post('/api/customer/logout', []);

    exit(0);
}

if ('change' !== $role) {
    throw new InvalidArgumentException('Unknown role.');
}
$signedIn = $post('/api/customer/login', ['email' => 'racing@example.org', 'password' => 'customer horse battery staple', 'hp' => ''] + get_object_vars($container->get(FormTokens::class)->issue(FormTokens::ACCOUNT_LOGIN)));
$cookie = $jar->get(SESSION, '/', 'localhost');

if (200 !== $signedIn || !$cookie instanceof Cookie) {
    throw new RuntimeException('The sign-in answered ' . $signedIn . '.');
}
file_put_contents($dir . '/cookie', $cookie->getValue());
$wait = static function () use ($dir): void {
    touch($dir . '/reached');

    for ($tries = 0; $tries < 1200; ++$tries) {
        clearstatcache();

        if (is_file($dir . '/go')) {
            return;
        }
        usleep(50_000);
    }

    throw new RuntimeException('The gate did not open within a minute.');
};

if ('hash' === trim((string) file_get_contents($dir . '/gate'))) {
    $hasher->onHash = $wait;
} else {
    $logger = $container->get('monolog.logger.security');
    assert($logger instanceof Logger);
    $waited = false;
    $logger->pushProcessor(static function (LogRecord $record) use ($wait, &$waited): LogRecord {
        if (!$waited && 'customer_password_changed' === ($record->context['event'] ?? null)) {
            $waited = true;
            $wait();
        }

        return $record;
    });
}
$changed = $post('/api/customer/change-password', ['currentPassword' => 'customer horse battery staple', 'newPassword' => 'a new sentence for the race to keep']);
echo $changed . ' ' . $client->request('GET', '/api/customer/me')->getStatusCode();
