<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Identity\Application\CloseOwnAccount;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Application\Users;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\UserStatus;
use App\Core\Identity\Presentation\Security\StaffRememberMe;
use App\Core\Shared\Application\FormTokens;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\ProbeKernel;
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

#[Group('critical')]
final class AccountSignInRaceTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    /** @return iterable<string, array{bool, bool}> */
    public static function closingAccounts(): iterable
    {
        foreach ([false, true] as $staff) {
            foreach ([false, true] as $remember) {
                yield ($staff ? 'mixed' : 'customer') . ($remember ? ' remembered' : ' session') => [$staff, $remember];
            }
        }
    }

    #[DataProvider('closingAccounts')]
    public function testClosingAfterPasswordVerificationUsesTheNormalFailureAndClearsTheProvisionalToken(bool $staff, bool $remember): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        $client->getKernelBrowser()->catchExceptions(false);
        $container = self::getContainer();
        $container->set(PasswordHasher::class, new SpyPasswordHasher());
        $container->get(SettingsSeeder::class)->seed();
        $address = 'closing-sign-in@example.org';
        $id = self::staff($address, profiles: $staff ? [Profile::Admin, Profile::Customer] : [Profile::Customer]);
        $close = $container->get(CloseOwnAccount::class);
        $user = $container->get(Users::class)->byId($id) ?? throw new \LogicException();
        $version = $user->securityVersion();
        $events = $container->get('security.event_dispatcher.staff');
        self::assertInstanceOf(EventDispatcherInterface::class, $events);
        $events->addListener(AuthenticationEvents::AUTHENTICATION_SUCCESS, static function () use ($close, $id, $version): void {
            $close($id, self::PASSWORD, 'closing-client', 'account', $version);
        });
        $form = $container->get(FormTokens::class)->issue(FormTokens::ACCOUNT_LOGIN);
        $response = $client->request('POST', '/api/login', [
            'headers' => ['Origin' => 'http://localhost'],
            'json'    => [
                'email'    => $address,
                'password' => self::PASSWORD,
                'remember' => $remember,
                'hp'       => '',
            ] + get_object_vars($form),
        ]);

        self::assertSame(401, $response->getStatusCode());
        self::assertSame([
            'type'   => 'about:blank',
            'title'  => 'Unauthorized',
            'status' => 401,
            'detail' => 'The sign-in was refused.',
            'code'   => 'invalid_credentials',
        ], $response->toArray(false));
        self::assertNull($container->get(TokenStorageInterface::class)->getToken());
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device'));

        foreach ($response->getHeaders(false)['set-cookie'] ?? [] as $cookie) {
            self::assertStringNotContainsString(StaffRememberMe::COOKIE . '=', $cookie);
        }
        $closed = $container->get(Users::class)->byId($id) ?? throw new \LogicException();
        self::assertSame($staff ? UserStatus::Active : UserStatus::Trash, $closed->status());
        self::assertSame($staff ? [Profile::Admin] : [Profile::Customer], $closed->profiles());
        $handler = $container->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);
        $records = array_values(array_filter(
            $handler->getRecords(),
            static fn (LogRecord $record): bool => 'login' === ($record->context['event'] ?? null),
        ));
        self::assertCount(1, $records);
        self::assertSame([
            'event'  => 'login',
            'entry'  => FormTokens::ACCOUNT_LOGIN,
            'result' => 'failure',
            'reason' => 'inactive',
            'userId' => $id,
        ], $records[0]->context);
        self::assertFalse($client->request('GET', '/api/session')->toArray()['authenticated']);
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ProbeKernel('test', false);
    }
}
