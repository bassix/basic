<?php

declare(strict_types=1);

namespace App\Tests\Functional\CustomerAccount;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Domain\LinkPurpose;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\CustomerAccountPages;
use App\Core\Shared\Application\FormTokens;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\CustomerLinks;
use App\Tests\Support\CustomerRegistrations;
use App\Tests\Support\MutableClock;
use App\Tests\Support\PersonKernel;
use App\Tests\Support\SpyPasswordHasher;
use App\Tests\Support\StaffAccounts;
use Monolog\Handler\TestHandler;
use Monolog\LogRecord;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;

/**
 * The five anonymous routes that lead to a password as forms (#2513; plan 31, R-31-33, R-31-34, AK-31-11): the form
 * purpose of the path before anything else, one answer for a bot, and logs without an address, a name or a token.
 */
#[Group('critical')]
final class CustomerCredentialFormTest extends ApiTestCase
{
    use CustomerAccounts;
    use CustomerLinks;
    use CustomerRegistrations;
    use StaffAccounts;

    private const string ADDRESS = 'canary-8d44@example.org';

    /** @var array<string, array{string, array<string, string>}> purpose and members by path */
    private const array ROUTES = [
        '/api/customer/password/forgot'   => [FormTokens::ACCOUNT_FORGOT, ['email' => self::ADDRESS]],
        '/api/customer/password/check'    => [FormTokens::ACCOUNT_RESET, []],
        '/api/customer/password/reset'    => [FormTokens::ACCOUNT_RESET, ['password' => self::NEW_CUSTOMER_PASSWORD]],
        '/api/customer/invitation/check'  => [FormTokens::INVITE, []],
        '/api/customer/invitation/accept' => [FormTokens::INVITE, ['password' => self::NEW_CUSTOMER_PASSWORD]],
    ];

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private Client $client;

    #[\Override]
    protected function setUp(): void
    {
        $this->client = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        $this->client->disableReboot();
        self::getContainer()->set(Clock::class, new MutableClock());
        self::getContainer()->set(PasswordHasher::class, new SpyPasswordHasher());
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::getContainer()->set(CustomerAccountPages::class, new CustomerAccountPages(true));
        self::customerAreaOn();
        self::registrationMode('invitation');
    }

    /** @return iterable<string, array{string}> */
    public static function routes(): iterable
    {
        foreach (array_keys(self::ROUTES) as $path) {
            yield $path => [$path];
        }
    }

    /** AK-31-11: 422 `token_invalid`; no window, record, mail intent, message or session. The staff purposes are foreign too. */
    #[DataProvider('routes')]
    public function testAForeignFormPurposeIsRefusedBeforeAnything(string $path): void
    {
        [$purpose, $body] = self::ROUTES[$path];
        $body += str_ends_with($path, 'forgot') ? [] : ['token' => $this->link($path)];
        $before = self::everything(['rate_limit_states', 'messenger_messages']);

        foreach (array_diff([FormTokens::ACCOUNT_FORGOT, FormTokens::ACCOUNT_RESET, FormTokens::INVITE, FormTokens::CONFIRM, FormTokens::REGISTER, FormTokens::FORGOT, FormTokens::RESET, 'login', 'account-login', 'email-change'], [$purpose]) as $foreign) {
            $refused = self::registrationPost($this->client, $path, $foreign, $body);
            self::assertSame([422, 'token_invalid'], [$refused->getStatusCode(), $refused->toArray(false)['code']], $foreign);
            self::assertArrayNotHasKey('set-cookie', $refused->getHeaders(false));
        }
        $bare = $this->client->request('POST', $path, ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'json' => $body]);
        self::assertSame('token_invalid', $bare->toArray(false)['code']);

        // A filled honeypot: nothing to learn for a bot, on a link route the refusal of a missing form token.
        $bot = self::registrationPost($this->client, $path, $purpose, ['hp' => 'http://spam.example'] + $body);
        self::assertSame(str_ends_with($path, 'forgot') ? [202, ''] : [422, 'token_invalid'], [$bot->getStatusCode(), 202 === $bot->getStatusCode() ? $bot->getContent() : $bot->toArray(false)['code']]);

        foreach (['entry' => 'admin', 'email' => self::ADDRESS, 'locale' => 'de', 'token' => str_repeat('a', 43), "\0email" => self::ADDRESS] as $member => $value) {
            if (!isset($body[$member])) {
                self::assertSame('invalid_request', self::registrationPost($this->client, $path, $purpose, $body + [$member => $value])->toArray(false)['code'], $member);
            }
        }
        self::assertSame(403, $this->client->request('POST', $path, ['headers' => ['Origin' => 'https://evil.example', 'Content-Type' => 'application/json'], 'body' => '{}'])->getStatusCode());
        self::assertSame(413, self::registrationPost($this->client, $path, $purpose, ['email' => str_repeat('x', 5000)])->getStatusCode());
        self::assertSame($before, self::everything(['rate_limit_states', 'messenger_messages']));

        self::customerAreaOn(false);
        self::assertSame(404, self::registrationPost($this->client, $path, $purpose, $body)->getStatusCode());
        self::assertSame($before, self::everything(['rate_limit_states', 'messenger_messages']), 'With the module off nothing is spent.');
        self::customerAreaOn();
        self::assertContains(self::registrationPost($this->client, $path, $purpose, $body)->getStatusCode(), [202, 204], 'The right form still works.');
    }

    /** AK-31-17 for these routes and the staff actions beside them. */
    public function testTheLogsNameIdsOnly(): void
    {
        $log = '';
        // The handler forgets its records with every request, so each one is followed by a collection.
        $collect = static function () use (&$log): void {
            $handler = self::getContainer()->get('monolog.handler.main');
            self::assertInstanceOf(TestHandler::class, $handler);
            $log .= implode("\n", array_map(static fn (LogRecord $record): string => $record->message . json_encode($record->context, \JSON_PARTIAL_OUTPUT_ON_ERROR), $handler->getRecords()));
        };
        self::signInAs($this->client, self::staff('operator@example.org'));
        $customer = self::staffPost($this->client, 'invitations', ['mainPerson' => ['email' => self::ADDRESS, 'firstName' => 'Nora-canary'], 'share' => true])->toArray()['id'];
        $collect();
        self::staffPost($this->client, 'invitations', ['mainPerson' => ['email' => self::ADDRESS]]);
        $collect();
        $invitation = self::tokenOf(self::mailsOf('account-invitation')[0]);

        foreach ([str_repeat('z', 43), $invitation] as $token) {
            self::invitationAccept($this->client, $token);
            $collect();
        }
        self::customerForgot($this->client, self::ADDRESS);
        $collect();
        self::handleResetRequests();
        $collect();
        $reset = self::tokenOf(self::mailsOf('password-reset')[0]);
        self::customerReset($this->client, $reset, 'one more long passphrase');
        $collect();
        self::customerReset($this->client, $reset, 'one more long passphrase');
        $collect();

        foreach (['deactivate' => 3, 'reactivate' => 4] as $action => $version) {
            self::assertSame(200, self::staffPost($this->client, self::mainOf($customer) . '/' . $action, ['version' => $version])->getStatusCode());
            $collect();
        }

        foreach (['customer_invited', 'customer_invitation_accepted', 'customer_password_forgot', 'customer_password_reset', 'customer_deactivated', 'customer_reactivated', $customer] as $expected) {
            self::assertStringContainsString($expected, $log);
        }

        foreach ([self::ADDRESS, 'Nora-canary', $invitation, $reset, str_repeat('z', 43), self::NEW_CUSTOMER_PASSWORD, 'one more long passphrase'] as $secret) {
            self::assertStringNotContainsString($secret, $log);
        }
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new PersonKernel('test', true);
    }

    /** A live link for this path. */
    private function link(string $path): string
    {
        $invites = str_contains($path, 'invitation');

        return self::linkOf((string) self::customerWith(self::ADDRESS, $invites ? 'invited' : 'active')['account'], $invites ? LinkPurpose::Invite : LinkPurpose::Reset);
    }
}
