<?php

declare(strict_types=1);

/*
 * One competing process of RegistrationConcurrencyTest: boots the application kernel on its own database connection
 * like a php-fpm worker, waits for the common start instant and does one thing to a registration or to its address.
 * Prints `done`, `refused` with the rejection code (`refused link_invalid`), or the class of any other failure.
 * Arguments: `register <address>`, `confirm <token>`, `create <address>` (staff add the customer), `trash <customer
 * id>` or `trash-registration <registration id>`, then the start instant (Unix seconds with fractions).
 */

use App\Core\CustomerAccount\Application\ConfirmCustomerRegistration;
use App\Core\CustomerAccount\Application\ManageRegistrations;
use App\Core\CustomerAccount\Application\RegisterCustomer;
use App\Core\Customers\Application\Person\ManagePeople;
use App\Core\Shared\Application\Rejected;
use App\Kernel;
use Symfony\Component\Dotenv\Dotenv;

require dirname(__DIR__, 2) . '/vendor/autoload.php';

new Dotenv()->bootEnv(dirname(__DIR__, 2) . '/.env');

$kernel = new Kernel('test', true);
$kernel->boot();
$container = $kernel->getContainer()->get('test.service_container');
$register = $container->get(RegisterCustomer::class);
$confirm = $container->get(ConfirmCustomerRegistration::class);
$people = $container->get(ManagePeople::class);
$registrations = $container->get(ManageRegistrations::class);
assert($register instanceof RegisterCustomer && $confirm instanceof ConfirmCustomerRegistration && $people instanceof ManagePeople && $registrations instanceof ManageRegistrations);
[, $mode, $subject, $start] = ($argv ?? []) + [null, '', '', '0'];
$wait = (float) $start - microtime(true);

if ($wait > 0) {
    usleep((int) ($wait * 1_000_000));
}
$actor = '01890000-0000-7000-8000-0000000eee09';

try {
    match ($mode) {
        // Each process is a client of its own, so that no window of a client decides.
        'register'           => $register('198.51.100.' . (1 + crc32((string) getmypid()) % 250), ['email' => $subject, 'locale' => 'en']),
        'confirm'            => $confirm('198.51.100.20', $subject, 'a fresh and long passphrase'),
        'create'             => $people->create($actor, ['mainPerson' => ['email' => $subject]]),
        'trash'              => $people->trash($actor, $subject, 1),
        'trash-registration' => $registrations->trash($actor, $subject, 1),
        default              => throw new LogicException('Unknown mode.'),
    };
    echo 'done';
} catch (Rejected $rejected) {
    echo 'refused ' . $rejected->reason->value;
} catch (Throwable $failure) {
    echo $failure::class;
}
