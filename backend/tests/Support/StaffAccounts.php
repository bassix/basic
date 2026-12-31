<?php

declare(strict_types=1);

namespace App\Tests\Support;

use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\Account;
use App\Core\Identity\Application\FindAccount;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Application\Users;
use App\Core\Identity\Domain\PlainPassword;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Identity\Presentation\Security\StaffUser;
use App\Core\Shared\Domain\EmailAddress;
use Doctrine\DBAL\Connection;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Uid\Uuid;

/** Staff accounts and sign-in payloads for functional tests; statuses other than `active` are set in the table directly. */
trait StaffAccounts
{
    use FormTokenHelpers;

    private const string PASSWORD = 'correct horse battery staple';

    /** @param non-empty-list<Profile> $profiles */
    private static function staff(string $email, string $status = 'active', array $profiles = [Profile::Admin]): string
    {
        $container = self::getContainer();
        $id = Uuid::v7()->toRfc4122();
        $hash = $container->get(PasswordHasher::class)->hash(PlainPassword::fromString(self::PASSWORD));
        $container->get(Users::class)->add(User::active($id, EmailAddress::fromString($email), $profiles, $hash, 'de', new \DateTimeImmutable('2031-03-01 10:00:00')));

        if ('active' !== $status) {
            self::db()->executeStatement('UPDATE app_user SET status = ?, password_hash = ? WHERE id = ?', [$status, 'pending' === $status ? null : $hash, $id]);
        }
        // The next request reads the table, not the object this test just created.
        $container->get(EntityManagerInterface::class)->clear();

        return $id;
    }

    /** A session of the account in the client's cookie jar without the sign-in request (the `staff` firewall). */
    private static function signInAs(Client $client, string $id): void
    {
        $account = self::getContainer()->get(FindAccount::class)($id);
        self::assertInstanceOf(Account::class, $account);
        $browser = $client->getKernelBrowser();
        $user = StaffUser::of($account);
        $browser->loginUser($user, 'staff');
        $request = new \Symfony\Component\HttpFoundation\Request();
        $request->setSession($browser->getSession() ?? throw new \LogicException('The test sign-in needs a session.'));
        self::getContainer()->get(\App\Core\Identity\Presentation\Security\DeviceSession::class)->start($request, $user);
        $request->getSession()->save();
    }

    private static function db(): Connection
    {
        return self::getContainer()->get(Connection::class);
    }

    /**
     * @param array<string, mixed> $override
     *
     * @return array<string, mixed>
     */
    private static function credentials(string $email, string $password = self::PASSWORD, array $override = []): array
    {
        $now = self::now();

        return $override + ['email' => $email, 'password' => $password, 'hp' => ''] + self::forge($now, $now, 'login');
    }
}
