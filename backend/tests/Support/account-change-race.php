<?php

declare(strict_types=1);

/*
 * One actor of AccountChangeRaceTest, as a process of its own with its own kernel and database connection, like a
 * php-fpm worker. Arguments: the role, then the directory of the gate files.
 *
 *   change      A browser signs in with the form named in `form` (`login` for the administration, `account-login`
 *               for "My account"), leaves the value of its session cookie in `cookie`, asks for a new password and
 *               stops at the gate named in `gate`: `hash` is under the account lock before the write, `changed` is
 *               after the write and before the session is renewed. There it writes `reached` and waits for `go`.
 *               Then the request finishes and the browser asks for its own details with the cookies the answers left.
 *               Prints the status of the change and of the details, for example `204 401`.
 *   sign-out    The same browser in a request of its own: `POST /api/logout` with the cookie in `cookie`. Prints
 *               `signed out` and the status.
 *   second      A second browser of the same person signs in, before the change starts: a sign-in waits for the
 *               account lock the change holds. It leaves its cookie in `second`. Prints `signed in`.
 *   end-others  That second browser ends the other sessions, with the cookie in `second`. Prints `ended others` and
 *               the status.
 *   end         An administrator ends all sessions of the account whose id is in `account`. Prints `ended`.
 */

use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Application\StaffAccess;
use App\Core\Shared\Application\FormTokens;
use App\Kernel;
use App\Tests\Support\SpyPasswordHasher;
use Monolog\Logger;
use Monolog\LogRecord;
use Symfony\Component\BrowserKit\Cookie;
use Symfony\Component\Dotenv\Dotenv;

require dirname(__DIR__, 2) . '/vendor/autoload.php';

new Dotenv()->bootEnv(dirname(__DIR__, 2) . '/.env');

const SESSION = '__Host-bx_session';
const HEADERS = ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'];
const PASSWORD = 'correct horse battery staple';

[, $role, $dir] = ($argv ?? []) + [null, '', ''];
$kernel = new Kernel('test', true);
$kernel->boot();
$container = $kernel->getContainer()->get('test.service_container');

if ('end' === $role) {
    $container->get(StaffAccess::class)->endSessions('an-administrator', trim((string) file_get_contents($dir . '/account')));
    echo 'ended';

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

if ('sign-out' === $role || 'end-others' === $role) {
    $jar->set(new Cookie(SESSION, trim((string) file_get_contents($dir . ('sign-out' === $role ? '/cookie' : '/second'))), null, '/', 'localhost', true));
    echo 'sign-out' === $role ? 'signed out ' . $post('/api/logout', []) : 'ended others ' . $post('/api/me/devices/end-others', []);

    exit(0);
}
$form = trim((string) file_get_contents($dir . '/form'));
$signedIn = $post('/api/login', ['email' => 'racing@example.org', 'password' => PASSWORD, 'hp' => ''] + get_object_vars($container->get(FormTokens::class)->issue($form)));
$cookie = $jar->get(SESSION, '/', 'localhost');

if (200 !== $signedIn || !$cookie instanceof Cookie) {
    throw new RuntimeException('The sign-in answered ' . $signedIn . '.');
}

if ('second' === $role) {
    file_put_contents($dir . '/second', $cookie->getValue());
    echo 'signed in';

    exit(0);
}

if ('change' !== $role) {
    throw new InvalidArgumentException('Unknown role.');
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
        if (!$waited && 'password_changed' === ($record->context['event'] ?? null) && 'success' === ($record->context['result'] ?? null)) {
            $waited = true;
            $wait();
        }

        return $record;
    });
}
$changed = $post('/api/me/change-password', ['currentPassword' => PASSWORD, 'newPassword' => 'a new sentence for the race to keep']);
echo $changed . ' ' . $client->request('GET', '/api/me')->getStatusCode();
