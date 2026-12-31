<?php

declare(strict_types=1);

namespace App\Tests\Functional\CustomerAccount;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\PersonKernel;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use Monolog\Handler\TestHandler;
use Monolog\LogRecord;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\EventDispatcher\EventDispatcherInterface;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Security\Core\Authentication\Token\Storage\TokenStorageInterface;
use Symfony\Component\Security\Core\AuthenticationEvents;

/**
 * A customer who is changed between the password check and the session (plan 31, R-31-56, R-31-59): the second look
 * in `CustomerAuthenticator::onAuthenticationSuccess` refuses with the answer of every refused sign-in, and no cookie,
 * no session row and no token stay behind. The staff side has `AccountSignInRaceTest` for the same instant.
 */
#[Group('critical')]
final class CustomerSignInRaceTest extends ApiTestCase
{
    use CustomerAccounts;
    use StaffAccounts;

    private const string REFUSED = '{"type":"about:blank","title":"Unauthorized","status":401,"detail":"The sign-in was refused.","code":"invalid_credentials"}';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    /** @return iterable<string, array{string}> */
    public static function changes(): iterable
    {
        yield 'the customer goes to the trash' => ["UPDATE customer SET status = 'trash'"];

        yield 'the account is deactivated' => ["UPDATE customer_account SET status = 'deactivated'"];

        yield 'the account gets a new security version' => ['UPDATE customer_account SET security_version = security_version + 1'];

        yield 'the account is removed' => ['DELETE FROM customer_account'];
    }

    #[DataProvider('changes')]
    public function testAChangeAfterThePasswordCheckIsTheNormalRefusalAndLeavesNoSession(string $change): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        $container = self::getContainer();
        $container->set(PasswordHasher::class, new SpyPasswordHasher());
        $container->get(SettingsSeeder::class)->seed();
        self::customerAreaOn();
        $ids = self::customerWith('racing@example.org');
        self::assertIsString($ids['account']);
        $events = $container->get('security.event_dispatcher.customer');
        self::assertInstanceOf(EventDispatcherInterface::class, $events);
        $changed = 0;
        // After the credentials were accepted and before the authenticator looks again.
        $events->addListener(AuthenticationEvents::AUTHENTICATION_SUCCESS, static function () use ($change, &$changed): void {
            $changed += (int) self::db()->executeStatement($change);
        });

        // With "stay signed in": the refusal must not leave a device or its cookie either.
        $response = self::customerSignIn($client, 'racing@example.org', override: ['remember' => true]);

        self::assertSame(1, $changed, 'The change happened in the one instant this test is about.');
        self::assertSame(401, $response->getStatusCode());
        self::assertSame(self::REFUSED, $response->getContent(false), 'The answer of every refused sign-in.');
        self::assertArrayNotHasKey('set-cookie', $response->getHeaders(false), 'No cookie of any area.');
        self::assertStringContainsString('no-store', (string) $response->getHeaders(false)['cache-control'][0]);
        self::assertSame([0, 0], [self::sessions('customer_session'), self::sessions('app_session')], 'No session row.');
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device'), 'No device and no remembered sign-in.');
        self::assertNull($container->get(TokenStorageInterface::class)->getToken(), 'The provisional token is gone.');

        $log = $container->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $log);
        $records = array_values(array_filter($log->getRecords(), static fn (LogRecord $record): bool => 'customer_login' === ($record->context['event'] ?? null)));
        self::assertCount(1, $records);
        self::assertSame(['event' => 'customer_login', 'result' => 'failure', 'reason' => 'inactive', 'accountId' => $ids['account']], $records[0]->context);

        self::assertSame('{"authenticated":false}', $client->request('GET', '/api/customer/session')->getContent());
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new PersonKernel('test', true);
    }
}
