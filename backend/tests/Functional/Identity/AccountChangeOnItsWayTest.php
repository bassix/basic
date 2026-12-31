<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Application\SignedInDeviceRecord;
use App\Core\Identity\Application\SignedInDevices;
use App\Core\Identity\Application\StaffAccess;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Application\FormTokens;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Event\OnFlushEventArgs;
use Doctrine\ORM\Events;
use Monolog\Logger;
use Monolog\LogRecord;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * A new password or a confirmed new address that is still on its way while something else ends the session, for a
 * staff member and for a customer account of today (issue 2829; R-32-30, R-32-33, R-95-35b9). The browser that made
 * the change stays signed in only for the security version the change itself wrote and only with the device its
 * session had: an administrator who ends all sessions right after the write, and a sign-out of the same browser
 * before it, both have the last word. `AccountChangeRaceTest` has the same instants with processes of their own.
 */
#[Group('critical')]
final class AccountChangeOnItsWayTest extends ApiTestCase
{
    use StaffAccounts;

    private const string OLD = 'anna@example.org';

    private const string NEW = 'anna.new@example.org';

    private const string NEW_PASSWORD = 'a new sentence for anna to keep';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private Client $client;

    private string $id = '';

    private string $entry = 'admin';

    #[\Override]
    protected function setUp(): void
    {
        $this->client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $this->client->disableReboot();
        self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());
        self::getContainer()->get(SettingsSeeder::class)->seed();
    }

    /** @return iterable<string, array{Profile, 'password'|'email'}> */
    public static function changes(): iterable
    {
        foreach (['a staff member' => Profile::Admin, 'a customer account of today' => Profile::Customer] as $who => $profile) {
            yield 'a new password of ' . $who => [$profile, 'password'];

            yield 'a confirmed new address of ' . $who => [$profile, 'email'];
        }
    }

    /** @return iterable<string, array{'password'|'email'}> */
    public static function staffChanges(): iterable
    {
        yield 'a new password' => ['password'];

        yield 'a confirmed new address' => ['email'];
    }

    /**
     * The change is written, and before its request answers an administrator ends all sessions of the account. Only a
     * staff account has that action in the administration.
     */
    #[DataProvider('staffChanges')]
    public function testASessionDoesNotSurviveEndAllSessionsThatCameRightAfterTheWrite(string $change): void
    {
        $this->signIn(Profile::Admin);
        $admin = self::staff('admin@example.org');
        $token = 'email' === $change ? $this->askedLink() : null;
        // The record of the change is written after the lock is released and before the session is renewed.
        $this->at('password' === $change ? 'password_changed' : 'email_changed', fn () => self::getContainer()->get(StaffAccess::class)->endSessions($admin, $this->id));

        self::assertSame(204, $this->change($token)->getStatusCode(), 'The change counts.');
        self::assertSame(401, $this->client->request('GET', '/api/me')->getStatusCode(), 'The session was kept for version 2 only, and that version is over.');
        self::assertSame([3, 0], [$this->version(), $this->devices()], 'One version for the change, one for the ending; no device is left, not even a dead one.');
    }

    /** The browser signs out while its change is on its way: its device and its session row are gone before the write. */
    #[DataProvider('changes')]
    public function testAChangeOnItsWayDoesNotSignInABrowserThatSignedOut(Profile $profile, string $change): void
    {
        $this->signIn($profile);
        $token = 'email' === $change ? $this->askedLink() : null;
        // What `POST /api/logout` of this browser leaves, see SessionLifecycleListener; the request itself runs in AccountChangeRaceTest.
        $signedOut = $this->beforeTheWrite(function (): void {
            self::db()->executeStatement('DELETE FROM remember_device WHERE user_id = ?', [$this->id]);
            self::db()->executeStatement('DELETE FROM app_session');
        });

        self::assertSame(204, $this->change($token)->getStatusCode(), 'The change counts.');
        self::assertTrue($signedOut->done, 'The sign-out happened in the instant this test is about.');
        self::assertSame(401, $this->client->request('GET', '/api/me')->getStatusCode(), 'The sign-out was the last word.');
        self::assertSame([2, 0], [$this->version(), $this->devices()], 'No device was started for a browser that had signed out.');
    }

    /** "End the other sessions" on a second device of the person, while the first has a change on its way. */
    #[DataProvider('changes')]
    public function testEndingTheOtherDevicesAlsoEndsTheOneWhoseChangeIsOnItsWay(Profile $profile, string $change): void
    {
        $this->signIn($profile);
        $second = $this->secondDevice();
        $token = 'email' === $change ? $this->askedLink() : null;
        $ended = $this->beforeTheWrite(fn () => self::getContainer()->get(SignedInDevices::class)->removeFor($this->id, $second));

        self::assertSame(204, $this->change($token)->getStatusCode(), 'The change counts.');
        self::assertTrue($ended->done);
        self::assertSame(401, $this->client->request('GET', '/api/me')->getStatusCode(), 'The device of this session was ended before the write.');
        self::assertSame([2, 0], [$this->version(), $this->devices()], 'The change ended the second device as well: its sessions stand for the version before.');
    }

    /** The normal case: the row of this device goes on with the new version, without its remember token; the others end. */
    #[DataProvider('changes')]
    public function testTheBrowserThatChangesStaysSignedInWithTheDeviceItHad(Profile $profile, string $change): void
    {
        $this->signIn($profile);
        $device = self::db()->fetchOne('SELECT id FROM remember_device WHERE user_id = ?', [$this->id]);
        self::db()->executeStatement('UPDATE remember_device SET series = ?, validator_hash = ?, remember_until = ? WHERE id = ?', ['a-series', 'a-hash', 2_000_000_000, $device]);
        $this->secondDevice();
        $token = 'email' === $change ? $this->askedLink() : null;

        self::assertSame(204, $this->change($token)->getStatusCode());
        self::assertSame(200, $this->client->request('GET', '/api/me')->getStatusCode(), 'This browser stays signed in.');
        self::assertSame(
            [['id' => $device, 'security_version' => 2, 'series' => null, 'validator_hash' => null, 'remember_until' => null]],
            array_map(
                static fn (array $row): array => ['id' => $row['id'], 'security_version' => (int) $row['security_version']] + $row,
                self::db()->fetchAllAssociative('SELECT id, security_version, series, validator_hash, remember_until FROM remember_device WHERE user_id = ?', [$this->id]),
            ),
            'One device is left, the one this session had, and a remember token of the old version does not come along.',
        );
    }

    /** The statement keeps one row only: of this account, at the version before, and not twice. */
    public function testADeviceOfAnotherAccountOrAnotherVersionIsNotKept(): void
    {
        $this->signIn(Profile::Admin);
        $devices = self::getContainer()->get(SignedInDevices::class);
        $device = self::db()->fetchOne('SELECT id FROM remember_device WHERE user_id = ?', [$this->id]);
        self::assertIsString($device);
        $other = self::staff('other@example.org');
        $now = self::now();

        self::assertFalse($devices->keep($device, $other, 1, 2, $now, $now + 43200), 'Not for another account.');
        self::assertFalse($devices->keep($device, $this->id, 2, 3, $now, $now + 43200), 'Not from a version the row does not stand for.');
        self::assertFalse($devices->keep('01890000-0000-7000-8000-00000000dead', $this->id, 1, 2, $now, $now + 43200), 'Not a row that is gone.');
        self::assertSame(1, (int) self::db()->fetchOne('SELECT security_version FROM remember_device WHERE id = ?', [$device]));
        self::assertTrue($devices->keep($device, $this->id, 1, 2, $now, $now + 43200));
        self::assertFalse($devices->keep($device, $this->id, 1, 2, $now, $now + 43200), 'And not a second time.');
        self::assertSame(2, (int) self::db()->fetchOne('SELECT security_version FROM remember_device WHERE id = ?', [$device]));
    }

    /** An administrator who gives the own account the customer access changes the own security version as well. */
    public function testOwnProfilesOnTheirWayDoNotSignInABrowserThatSignedOut(): void
    {
        self::getContainer()->get(ModuleStates::class)->save('customers', true);
        $this->signIn(Profile::Admin);
        $signedOut = $this->beforeTheWrite(fn (): int|string => self::db()->executeStatement('DELETE FROM remember_device WHERE user_id = ?', [$this->id]));
        $changed = $this->client->request('PATCH', '/api/admin/users/' . $this->id . '/profiles', [
            'headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/merge-patch+json'],
            'json'    => ['profiles' => ['ROLE_ADMIN', 'ROLE_CUSTOMER']],
        ]);

        self::assertSame(200, $changed->getStatusCode(), $changed->getContent(false));
        self::assertTrue($signedOut->done);
        self::assertSame(401, $this->client->request('GET', '/api/me')->getStatusCode());
        self::assertSame([2, 0], [$this->version(), $this->devices()]);
    }

    /**
     * Runs the closure once, inside the change, when the account is about to be written under its lock.
     *
     * @return object{done: bool}
     */
    private function beforeTheWrite(\Closure $run): object
    {
        $listener = new class($run) {
            public bool $done = false;

            public function __construct(private readonly \Closure $run)
            {
            }

            public function onFlush(OnFlushEventArgs $event): void
            {
                $accounts = array_filter($event->getObjectManager()->getUnitOfWork()->getScheduledEntityUpdates(), static fn (object $entity): bool => $entity instanceof User);

                if (!$this->done && [] !== $accounts) {
                    $this->done = true;
                    ($this->run)();
                }
            }
        };
        self::getContainer()->get(EntityManagerInterface::class)->getEventManager()->addEventListener(Events::onFlush, $listener);

        return $listener;
    }

    /** The device of a second browser of the same person; returns its id. */
    private function secondDevice(): string
    {
        $now = self::now();
        $id = Uuid::v7()->toRfc4122();
        self::getContainer()->get(SignedInDevices::class)->add(new SignedInDeviceRecord($id, $this->id, 'Firefox · Linux', $now, $now, $now + 43200, 1, entry: $this->entry));
        self::assertSame(2, $this->devices());

        return $id;
    }

    private function signIn(Profile $profile): void
    {
        $this->id = self::staff(self::OLD, profiles: [$profile]);
        $this->entry = Profile::Customer === $profile ? 'account' : 'admin';
        $now = self::now();
        // The form of the sign-in names the entry: the administration, or "My account" of the website.
        $form = self::forge($now, $now, Profile::Customer === $profile ? 'account-login' : 'login');
        $signedIn = $this->post('/api/login', ['email' => self::OLD, 'password' => self::PASSWORD, 'hp' => ''] + $form);
        self::assertSame(200, $signedIn->getStatusCode(), $signedIn->getContent(false));
        self::assertSame(1, $this->devices());
    }

    /** The new password, or with a token the confirmation of the new address. */
    private function change(?string $token): ResponseInterface
    {
        if (null === $token) {
            return $this->post('/api/me/change-password', ['currentPassword' => self::PASSWORD, 'newPassword' => self::NEW_PASSWORD]);
        }

        return $this->post('/api/account/email/' . $this->entry . '/confirm', ['token' => $token] + get_object_vars(self::getContainer()->get(FormTokens::class)->issue(FormTokens::EMAIL_CHANGE)));
    }

    /** Asks for the new address and returns the token of the mailed link. */
    private function askedLink(): string
    {
        self::assertSame(202, $this->post('/api/me/email', ['newEmail' => self::NEW, 'password' => self::PASSWORD])->getStatusCode());
        $mail = self::getContainer()->get(EntityManagerInterface::class)->getRepository(MailIntent::class)->findOneBy(['occasion' => 'account-email-change']);
        self::assertInstanceOf(MailIntent::class, $mail);
        $link = $mail->payload()['request']['fields']['link'] ?? null;
        self::assertIsString($link);
        parse_str((string) parse_url(self::getContainer()->get(FieldSealer::class)->open($link), \PHP_URL_QUERY), $query);
        self::assertIsString($query['token'] ?? null);

        return $query['token'];
    }

    /** Runs the closure once, at the instant the security log gets the success of this event. */
    private function at(string $event, \Closure $run): void
    {
        $logger = self::getContainer()->get('monolog.logger.security');
        self::assertInstanceOf(Logger::class, $logger);
        $done = false;
        $logger->pushProcessor(static function (LogRecord $record) use ($event, $run, &$done): LogRecord {
            if (!$done && $event === ($record->context['event'] ?? null) && 'failure' !== ($record->context['result'] ?? null)) {
                $done = true;
                $run();
            }

            return $record;
        });
    }

    /** @param array<string, mixed> $body */
    private function post(string $path, array $body): ResponseInterface
    {
        return $this->client->request('POST', $path, ['headers' => ['Origin' => 'http://localhost'], 'json' => $body]);
    }

    private function version(): int
    {
        return (int) self::db()->fetchOne('SELECT security_version FROM app_user WHERE id = ?', [$this->id]);
    }

    private function devices(): int
    {
        return (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device WHERE user_id = ?', [$this->id]);
    }
}
