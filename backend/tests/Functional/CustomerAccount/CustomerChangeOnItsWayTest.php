<?php

declare(strict_types=1);

namespace App\Tests\Functional\CustomerAccount;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\CustomerAccount\Application\EndCustomerSessions;
use App\Core\Customers\Application\Person\CustomerId;
use App\Core\Customers\Application\Person\People;
use App\Core\Customers\Application\Person\PersonId;
use App\Core\Customers\Infrastructure\Persistence\Person\DbalPeople;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Mail\Application\ForgetMailRecords;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Shared\Application\FieldSealer;
use App\Core\Shared\Application\FormTokens;
use App\Core\Shared\Infrastructure\Session\SessionRows;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\InterleavedPeople;
use App\Tests\Support\PersonKernel;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use Doctrine\ORM\EntityManagerInterface;
use Monolog\Logger;
use Monolog\LogRecord;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * A new password or a confirmed new address that is still on its way while something else ends the session (plan 31,
 * R-31-39). The browser that made the change stays signed in only for the security version the change itself wrote
 * and only with the device its session had: staff who end all sessions right after the write, and a sign-out of the
 * same browser before it, both have the last word. `CustomerChangeRaceTest` has the same instants with processes of
 * their own.
 */
#[Group('critical')]
final class CustomerChangeOnItsWayTest extends ApiTestCase
{
    use CustomerAccounts;
    use StaffAccounts;

    private const string ME = '/api/customer/me';

    private const string OLD = 'carla@example.org';

    private const string NEW = 'carla.new@example.org';

    private const string NEW_PASSWORD = 'a new sentence for carla to keep';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private Client $client;

    private SpyPasswordHasher $hasher;

    private InterleavedPeople $people;

    /** @var array{customer: string, person: string, account: ?string} */
    private array $carla;

    protected function setUp(): void
    {
        $this->client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $this->client->disableReboot();
        self::getContainer()->set(PasswordHasher::class, $this->hasher = new SpyPasswordHasher());
        // The real store, with a hook at the instant the confirmation moves the address.
        self::getContainer()->set(People::class, $this->people = new InterleavedPeople(new DbalPeople(self::db(), new SessionRows(self::db()), self::getContainer()->get(ForgetMailRecords::class))));
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::customerAreaOn();
        $this->carla = self::customerWith(self::OLD);
        self::customerSignIn($this->client, self::OLD);
    }

    /** @return iterable<string, array{'password'|'email'}> */
    public static function changes(): iterable
    {
        yield 'a new password' => ['password'];

        yield 'a confirmed new address' => ['email'];
    }

    /** The change is written, and before its request answers staff end all sessions of the customer. */
    #[DataProvider('changes')]
    public function testASessionDoesNotSurviveEndAllSessionsThatCameRightAfterTheWrite(string $change): void
    {
        $token = 'email' === $change ? $this->askedLink() : null;
        $ended = null;
        // The record of the change is written after the lock is released and before the session is renewed.
        $this->at('password' === $change ? 'customer_password_changed' : 'customer_email_changed', function () use (&$ended): void {
            $ended = self::getContainer()->get(EndCustomerSessions::class)('staff-member', new CustomerId($this->carla['customer']), new PersonId($this->carla['person']));
        });

        self::assertSame(204, $this->change($token)->getStatusCode(), 'The change counts.');
        self::assertSame(EndCustomerSessions::ENDED, $ended);
        self::assertSame([3, 0], [$this->version(), $this->devices()], 'One version for the change, one for the ending; no device is left.');
        self::assertSame(401, $this->client->request('GET', self::ME)->getStatusCode(), 'The session was kept for version 2 only, and that version is over.');
        self::assertSame('{"authenticated":false}', $this->client->request('GET', '/api/customer/session')->getContent());
    }

    /**
     * The browser signs out while its change is on its way: under the customer lock while the new password is hashed,
     * or inside the transaction of the confirmation just before the address moves.
     */
    #[DataProvider('changes')]
    public function testAChangeOnItsWayDoesNotSignInABrowserThatSignedOut(string $change): void
    {
        $token = 'email' === $change ? $this->askedLink() : null;
        // What `POST /api/customer/logout` of the same browser does: the device of the session and its row go.
        $signOut = function (): void {
            self::db()->executeStatement('DELETE FROM remember_device WHERE user_id = ?', [$this->carla['account']]);
            self::db()->executeStatement('DELETE FROM customer_session');
        };
        $this->hasher->onHash = 'password' === $change ? $signOut : null;
        $this->people->first = 'email' === $change ? $signOut : null;

        self::assertSame(204, $this->change($token)->getStatusCode(), 'The change counts.');
        self::assertSame([2, 0], [$this->version(), $this->devices()], 'No device was started for a browser that had signed out.');
        self::assertSame(401, $this->client->request('GET', self::ME)->getStatusCode(), 'The sign-out was the last word.');
        self::assertSame('{"authenticated":false}', $this->client->request('GET', '/api/customer/session')->getContent());
        self::assertSame(0, (int) self::db()->fetchOne("SELECT COUNT(*) FROM customer_session WHERE sess_data LIKE '%CustomerUser%'"), 'No stored session names the account.');
    }

    /**
     * The browser of another customer confirms nothing (R-31-39): the link stays live, and each of the two accounts
     * keeps its devices at its version. That a device of another account is never carried over is the statement's own
     * rule, in `KeptDeviceTest`.
     */
    public function testAnotherCustomerConfirmsNothingAndBothAccountsKeepTheirDevices(): void
    {
        $token = $this->askedLink();
        $this->client->getKernelBrowser()->getCookieJar()->clear();
        $dora = self::customerWith('dora@example.org');
        self::customerSignIn($this->client, 'dora@example.org');
        $devices = static fn (): array => self::db()->fetchAllAssociative('SELECT id, security_version FROM remember_device WHERE user_id = ?', [$dora['account']]);
        $before = $devices();
        self::assertCount(1, $before);

        // Dora's browser sends Carla's link and names its own device.
        $refused = $this->change($token);
        self::assertSame([401, 'sign_in_required'], [$refused->getStatusCode(), $refused->toArray(false)['code'] ?? null]);
        self::assertSame([1, 1], [$this->version(), $this->devices()], 'The account that asked is as it was.');
        self::assertSame($before, $devices(), 'The other customer keeps their device at their version.');
        self::assertSame(200, $this->client->request('GET', self::ME)->getStatusCode(), 'And stays signed in as themselves.');
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new PersonKernel('test', true);
    }

    /** The new password, or with a token the confirmation of the new address. */
    private function change(?string $token): ResponseInterface
    {
        if (null === $token) {
            return $this->post('/api/customer/change-password', ['currentPassword' => self::CUSTOMER_PASSWORD, 'newPassword' => self::NEW_PASSWORD]);
        }

        return $this->post('/api/customer/email/confirm', ['token' => $token, 'hp' => ''] + get_object_vars(self::getContainer()->get(FormTokens::class)->issue(FormTokens::EMAIL_CHANGE)));
    }

    /** Asks for the new address and returns the token of the mailed link. */
    private function askedLink(): string
    {
        self::assertSame(202, $this->post('/api/customer/email', ['newEmail' => self::NEW, 'password' => self::CUSTOMER_PASSWORD])->getStatusCode());
        $mail = self::getContainer()->get(EntityManagerInterface::class)->getRepository(MailIntent::class)->findOneBy(['occasion' => 'account-email-change']);
        self::assertInstanceOf(MailIntent::class, $mail);
        $link = $mail->payload()['request']['fields']['link'] ?? null;
        self::assertIsString($link);
        parse_str((string) parse_url(self::getContainer()->get(FieldSealer::class)->open($link), \PHP_URL_QUERY), $query);
        self::assertIsString($query['token'] ?? null);

        return $query['token'];
    }

    /** Runs the closure once, at the instant the security log gets this event. */
    private function at(string $event, \Closure $run): void
    {
        $logger = self::getContainer()->get('monolog.logger.security');
        self::assertInstanceOf(Logger::class, $logger);
        $done = false;
        $logger->pushProcessor(static function (LogRecord $record) use ($event, $run, &$done): LogRecord {
            if (!$done && $event === ($record->context['event'] ?? null)) {
                $done = true;
                $run();
            }

            return $record;
        });
    }

    /** @param array<string, mixed> $body */
    private function post(string $path, array $body): ResponseInterface
    {
        return $this->client->request('POST', $path, ['headers' => ['Origin' => self::SITE, 'Content-Type' => 'application/json'], 'body' => json_encode($body, \JSON_THROW_ON_ERROR)]);
    }

    private function version(): int
    {
        return (int) self::db()->fetchOne('SELECT security_version FROM customer_account WHERE id = ?', [$this->carla['account']]);
    }

    private function devices(): int
    {
        return (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device WHERE user_id = ?', [$this->carla['account']]);
    }
}
