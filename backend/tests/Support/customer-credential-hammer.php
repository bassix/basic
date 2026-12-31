<?php

declare(strict_types=1);

/*
 * One competing process of CustomerCredentialConcurrencyTest: boots the application kernel on its own database
 * connection like a php-fpm worker, says `ready` on the error stream, waits for the file that holds the start instant
 * (Unix seconds with fractions), then for that instant, and does one thing with the account of a customer. Prints
 * `done`, `refused` with the rejection code (`refused link_invalid`), or the class of any other failure. Arguments: what
 * to do, the token or id it is done with, and the file.
 */

use App\Core\CustomerAccount\Application\AcceptCustomerInvitation;
use App\Core\CustomerAccount\Application\ConfirmCustomerRegistration;
use App\Core\CustomerAccount\Application\CustomerAccounts;
use App\Core\CustomerAccount\Application\CustomerResetRequested;
use App\Core\CustomerAccount\Application\InviteCustomer;
use App\Core\CustomerAccount\Application\ManageCustomerAccess;
use App\Core\CustomerAccount\Application\RegisterCustomer;
use App\Core\CustomerAccount\Application\ResetCustomerPassword;
use App\Core\CustomerAccount\Application\SendCustomerReset;
use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\ManagePeople;
use App\Core\Customers\Application\Person\PersonId;
use App\Core\Shared\Application\AntiSpam\ClientKey;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Kernel;
use Symfony\Component\Dotenv\Dotenv;

require dirname(__DIR__, 2) . '/vendor/autoload.php';

new Dotenv()->bootEnv(dirname(__DIR__, 2) . '/.env');

$kernel = new Kernel('test', true);
$kernel->boot();
$container = $kernel->getContainer()->get('test.service_container');
$accept = $container->get(AcceptCustomerInvitation::class);
$reset = $container->get(ResetCustomerPassword::class);
$access = $container->get(ManageCustomerAccess::class);
$invite = $container->get(InviteCustomer::class);
$confirm = $container->get(ConfirmCustomerRegistration::class);
$people = $container->get(ManagePeople::class);
$worker = $container->get(SendCustomerReset::class);
$register = $container->get(RegisterCustomer::class);
$keys = $container->get(ClientKey::class);
$accounts = $container->get(CustomerAccounts::class);
$clock = $container->get(Clock::class);
assert($accept instanceof AcceptCustomerInvitation && $reset instanceof ResetCustomerPassword && $access instanceof ManageCustomerAccess && $invite instanceof InviteCustomer && $confirm instanceof ConfirmCustomerRegistration && $people instanceof ManagePeople && $worker instanceof SendCustomerReset && $register instanceof RegisterCustomer && $keys instanceof ClientKey && $accounts instanceof CustomerAccounts && $clock instanceof Clock);
[, $mode, $subject, $start] = ($argv ?? []) + [null, '', '', ''];
// Only now does the time run: a slow start of PHP is no waiting for a lock, and nobody is late for the common instant.
fwrite(STDERR, "ready\n");

for ($i = 0; !is_file($start); ++$i) {
    // Nobody waits for this process any more after a minute.
    if ($i >= 12_000) {
        exit(1);
    }
    usleep(5_000);
}
$wait = (float) file_get_contents($start) - microtime(true);

if ($wait > 0) {
    usleep((int) ($wait * 1_000_000));
}
$actor = '01890000-0000-7000-8000-0000000eee09';
$password = 'a fresh and long passphrase';
// The commands of staff name the customer; the race is about the main person.
$person = static fn (): PersonId => ($accounts->holdersOf(new CustomerId($subject)) ?? [])[0]->personId;

try {
    match ($mode) {
        'accept'     => $accept('198.51.100.20', $subject, $password),
        'reset'      => $reset('198.51.100.20', $subject, $password),
        'confirm'    => $confirm('198.51.100.20', $subject, $password),
        'trash'      => $people->trash($actor, $subject, 1),
        'delete'     => $people->delete($actor, $subject, 1),
        'deactivate' => $access->deactivate($actor, new CustomerId($subject), $person(), 1),
        'correct'    => $people->edit($actor, $subject, ['version' => 1, 'mainPerson' => ['email' => 'corrected@example.org']]),
        // The account and the id of the request, separated by a comma.
        'worker'   => $worker(new CustomerResetRequested(explode(',', $subject)[1], explode(',', $subject)[0], $keys->emailKey('parallel@example.org'), $clock->now()->getTimestamp(), null)),
        'register' => $register('198.51.100.20', ['email' => $subject, 'locale' => 'en']),
        'invite'   => $invite->invite($actor, new CustomerId($subject), $person(), ['version' => 1]),
        default    => throw new LogicException('Unknown mode.'),
    };
    echo 'done';
} catch (Rejected $rejected) {
    echo 'refused ' . $rejected->reason->value;
} catch (Throwable $failure) {
    echo $failure::class;
}
