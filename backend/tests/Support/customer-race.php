<?php

declare(strict_types=1);

/*
 * One competing process of CustomerClosingRaceTest: boots the person kernel on its own database connection like a
 * php-fpm worker and does one thing to one customer. Prints `done`, `refused` with the rejection code, `unknown` for a
 * customer who is not there, `signed out` for a session that ended, or the class and message of any other failure.
 * Arguments: what to do; the customer id; the account id; the path of the signal; a statement; the token of a link; the id of
 * the person. For the last two works the account is the one of a member of staff, and the token is the id of an administrator. The
 * customer closes the account (`close`), adds an address in another browser (`own-address`), confirms a new address (`move`),
 * downloads the data (`export`) or writes a comment (`comment`), the last two from behind the firewall with the session of version
 * 1. Staff add an address (`address`) or deactivate the account (`deactivate`), and the replay after a restore erases the
 * customer (`erase`). A member of staff exports the customer (`staff-export`), and an administrator who holds the lock of the
 * customer deactivates that member (`dismiss`). The person renames the company (`details`), and the console gives the address of
 * the race a password (`grant`, `unknown` when nobody got it).
 * With a statement the process stops right before it, inside its transaction, writes the signal and goes on after a
 * second. Without one it waits for the signal before it starts its work.
 */

use ApiPlatform\Metadata\Get;
use App\Core\CustomerAccount\Application\CloseCustomerAccount;
use App\Core\CustomerAccount\Application\ConfirmCustomerEmailChange;
use App\Core\CustomerAccount\Application\CustomerAccount;
use App\Core\CustomerAccount\Application\GrantCustomerAccount;
use App\Core\CustomerAccount\Application\ManageCustomerAccess;
use App\Core\CustomerAccount\Application\SubmitCustomerComment;
use App\Core\CustomerAccount\Presentation\Api\CustomerExportState;
use App\Core\CustomerAccount\Presentation\Security\CustomerUser;
use App\Core\CustomerAccount\Presentation\Security\StillSignedIn;
use App\Core\Customers\Application\Person\CustomerAddresses;
use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\ManagePeople;
use App\Core\Customers\Application\Person\OwnProfile;
use App\Core\Customers\Application\Person\PersonId;
use App\Core\Customers\Application\Person\UnknownPerson;
use App\Core\Customers\Application\Person\Viewer;
use App\Core\Customers\Presentation\Api\Person\PersonExportState;
use App\Core\Identity\Application\FindAccount;
use App\Core\Identity\Application\StaffAccess;
use App\Core\Identity\Presentation\Security\StaffUser;
use App\Core\Shared\Application\AntiSpam\Submission;
use App\Core\Shared\Application\Rejected;
use App\Tests\Support\PersonKernel;
use Symfony\Component\Dotenv\Dotenv;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Core\Exception\AccessDeniedException;
use Symfony\Component\Security\Core\Exception\AuthenticationCredentialsNotFoundException;
use Symfony\Component\Security\Http\Authenticator\Token\PostAuthenticationToken;

require dirname(__DIR__, 2) . '/vendor/autoload.php';

new Dotenv()->bootEnv(dirname(__DIR__, 2) . '/.env');

[, $work, $customer, $account, $signal, $stopAt, $token, $person] = ($argv ?? []) + [null, '', '', '', '', '', '', ''];
$kernel = new PersonKernel('test', true);
$kernel->boot();
$container = $kernel->getContainer()->get('test.service_container');
$people = $container->get(ManagePeople::class);
$addresses = $container->get(CustomerAddresses::class);
$close = $container->get(CloseCustomerAccount::class);
$access = $container->get(ManageCustomerAccess::class);
$move = $container->get(ConfirmCustomerEmailChange::class);
$comment = $container->get(SubmitCustomerComment::class);
$export = $container->get(CustomerExportState::class);
$tokens = $container->get(TokenStorageInterface::class);
assert($people instanceof ManagePeople && $addresses instanceof CustomerAddresses && $close instanceof CloseCustomerAccount && $access instanceof ManageCustomerAccess);
assert($move instanceof ConfirmCustomerEmailChange && $comment instanceof SubmitCustomerComment && $export instanceof CustomerExportState && $tokens instanceof TokenStorageInterface);
$profile = $container->get(OwnProfile::class);
$signedIn = $container->get(StillSignedIn::class);
$grant = $container->get(GrantCustomerAccount::class);
assert($profile instanceof OwnProfile && $signedIn instanceof StillSignedIn && $grant instanceof GrantCustomerAccount);
$staffExport = $container->get(PersonExportState::class);
$staff = $container->get(StaffAccess::class);
$locks = $container->get('app.limiter_lock_factory');
assert($staffExport instanceof PersonExportState && $staff instanceof StaffAccess && $locks instanceof LockFactory);
$member = 'staff-export' === $work ? $container->get(FindAccount::class)($account) : null;
$tokens->setToken(null !== $member ? new PostAuthenticationToken(StaffUser::of($member), 'staff', $member->profiles) : new PostAuthenticationToken(CustomerUser::of(new CustomerAccount($account, new PersonId($person), new CustomerId($customer), 1, true, null)), 'customer', []));

if ('' !== $stopAt) {
    $kernel->statementFault()->reach([$stopAt], static function () use ($signal): void {
        file_put_contents($signal, 'inside');
        usleep(1_000_000);
    });
} else {
    // Longer than any boot of the other process; without the signal the test fails by its answers.
    for ($tries = 0; $tries < 1200 && !is_file($signal); ++$tries) {
        usleep(50_000);
        clearstatcache();
    }
}

try {
    match ($work) {
        'close'                  => $close($account, 1, 'customer horse battery staple', '192.0.2.1'),
        'erase'                  => $people->eraseReplayed($customer),
        'address', 'own-address' => (static function () use ($addresses, $work, $customer, $account): void {
            [$viewer, $actor] = 'address' === $work ? [Viewer::Staff, 'operator'] : [Viewer::Self, $account];
            $id = new CustomerId($customer);
            $addresses->add($id, $viewer, $actor, ['version' => $addresses->list($id, $viewer)['version'], 'lastName' => 'Race', 'street' => 'Race Street 1', 'postalCode' => '41542', 'city' => 'Dormagen', 'country' => 'DE']);
        })(),
        'deactivate'   => $access->deactivate('operator', new CustomerId($customer), new PersonId($person), 1),
        'move'         => $move('192.0.2.1', $token, $account),
        'comment'      => $comment($account, new CustomerId($customer), 1, Submission::fromPayload('comment', '192.0.2.1', [])),
        'export'       => $export->provide(new Get()),
        'staff-export' => $staffExport->provide(new Get(), ['id' => $customer], ['request' => new Request(['version' => '1', 'scope' => 'person'])]),
        'details'      => $profile->change(new PersonId($person), [
            'version'  => $profile->of(new PersonId($person))?->version,
            'customer' => ['companyName' => 'Taken over Ltd'],
        ], $signedIn->of(CustomerUser::of(new CustomerAccount($account, new PersonId($person), new CustomerId($customer), 1, true, null)))),
        'grant'   => 'updated' === $grant('closing-race@example.org', 'another horse battery staple') ? null : throw new UnknownPerson(),
        'dismiss' => (static function () use ($locks, $staff, $customer, $account, $token): void {
            $lock = $locks->createLock('customer-' . $customer);
            $lock->acquire(true);

            try {
                $staff->deactivate($token, $account);
            } finally {
                $lock->release();
            }
        })(),
        default => throw new InvalidArgumentException('Unknown work.'),
    };
    echo 'done';
} catch (Rejected $rejected) {
    echo 'refused ' . $rejected->reason->value;
} catch (UnknownPerson) {
    echo 'unknown';
} catch (AccessDeniedException|AuthenticationCredentialsNotFoundException) {
    echo 'signed out';
} catch (Throwable $failure) {
    echo $failure::class . ': ' . $failure->getMessage();
}
