<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Domain\Profile;
use App\Tests\Support\StaffAccounts;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * Staff sign-in (R-32-10, R-95-15, R-95-30): hardened cookie with a rotated id, one uniform refusal, the form token
 * rules, `/api/me` and the server-side logout. Requests go over https so the client sends the `Secure` cookie back.
 */
#[Group('critical')]
final class LoginTest extends ApiTestCase
{
    use StaffAccounts;

    public const string COOKIE = '__Host-bx_session';

    private const string ORIGIN = 'http://localhost';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testAnActiveAccountSignsInWithAHardenedCookieAndARotatedId(): void
    {
        $client = $this->https();
        $id = self::staff('anna@example.org', profiles: [Profile::Contact]);
        $planted = str_repeat('a', 32);
        $client->getKernelBrowser()->getCookieJar()->set(new \Symfony\Component\BrowserKit\Cookie(self::COOKIE, $planted, null, '/', 'localhost', true));

        $response = $this->login($client, self::credentials('anna@example.org'));
        self::assertResponseStatusCodeSame(200);
        self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
        $cookie = $this->sessionCookie($response);
        self::assertMatchesRegularExpression('/^__Host-bx_session=[^;]+; path=\/; secure; httponly; samesite=strict$/', $cookie);
        $first = $this->cookieValue($cookie);
        self::assertNotSame($planted, $first, 'A planted session id never survives the login.');
        $account = $response->toArray();
        self::assertMatchesRegularExpression('/^[a-f0-9]{64}$/', $account['version']);
        self::assertFalse($account['emailChangePending']);
        self::assertSame([], $account['accountEntries']);
        unset($account['version'], $account['emailChangePending'], $account['accountEntries']);
        self::assertSame([
            'id'          => $id,
            'email'       => 'anna@example.org',
            'displayName' => '',
            'locale'      => 'de',
            'profiles'    => ['ROLE_CONTACT'],
            'permissions' => [
                'account.access', 'account.export', 'admin.access', 'contact.read', 'contact.reply', 'contact.status', 'mail.outbox.read',
                'mail.status.read.service', 'me.email', 'me.password', 'me.read', 'me.update',
            ],
            'localeChosen' => false,
            'modules'      => ['website', 'admin', 'email', 'contact', 'pages', 'blog', 'media', 'newsletter', 'statistics'],
        ], $account);

        $again = $this->login($client, self::credentials('anna@example.org'));
        $second = $this->cookieValue($this->sessionCookie($again));
        self::assertNotSame($first, $second, 'A second login rotates the existing session id as well.');
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_session WHERE sess_id = ?', [$first]), 'The old session row is destroyed.');
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_session WHERE sess_id = ?', [$second]));
    }

    /** @return iterable<string, array{string, string, array<string, mixed>}> */
    public static function refusals(): iterable
    {
        yield 'unknown address' => ['nobody@example.org', self::PASSWORD, []];

        yield 'wrong password' => ['active@example.org', 'not the password', []];

        yield 'pending account' => ['pending@example.org', self::PASSWORD, []];

        yield 'deactivated account' => ['deactivated@example.org', self::PASSWORD, []];

        yield 'filled honeypot' => ['active@example.org', self::PASSWORD, ['hp' => 'https://spam.example']];

        yield 'password over 128 characters' => ['active@example.org', str_repeat('p', 129), []];

        yield 'address over 254 characters' => [str_repeat('a', 243) . '@example.org', self::PASSWORD, []];

        yield 'password not a string' => ['active@example.org', '', ['password' => ['correct']]];
    }

    /** @param array<string, mixed> $override */
    #[DataProvider('refusals')]
    public function testEveryRefusalIsTheSameAnswerWithoutASession(string $email, string $password, array $override): void
    {
        $client = $this->https();
        self::staff('active@example.org');
        self::staff('pending@example.org', 'pending');
        self::staff('deactivated@example.org', 'deactivated');

        $response = $this->login($client, self::credentials($email, $password, $override));

        self::assertSame(401, $response->getStatusCode());
        self::assertSame('application/problem+json', $response->getHeaders(false)['content-type'][0]);
        self::assertSame('{"type":"about:blank","title":"Unauthorized","status":401,"detail":"The sign-in was refused.","code":"invalid_credentials"}', $response->getContent(false));
        self::assertArrayNotHasKey('set-cookie', $response->getHeaders(false));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_session'));
    }

    /** @return iterable<string, array{\Closure(array<string, mixed>): array<string, mixed>, string}> */
    public static function badTokens(): iterable
    {
        yield 'missing sig' => [static function (array $body): array {
            unset($body['sig']);

            return $body;
        }, 'token_invalid'];

        yield 'forged sig' => [static fn (array $body): array => ['sig' => str_repeat('0', 64)] + $body, 'token_invalid'];

        yield 'future ts' => [static fn (array $body): array => self::forge(self::now(), self::now() + 600, 'login') + $body, 'token_invalid'];

        yield 'token of the contact form' => [static fn (array $body): array => self::forge(self::now(), self::now(), 'contact') + $body, 'token_invalid'];

        yield 'expired token' => [static fn (array $body): array => self::forge(self::now() - 7300, self::now() - 7201, 'login') + $body, 'token_expired'];
    }

    /** @param \Closure(array<string, mixed>): array<string, mixed> $tamper */
    #[DataProvider('badTokens')]
    public function testAnInvalidTokenIs422WithoutASession(\Closure $tamper, string $code): void
    {
        $client = $this->https();
        self::staff('active@example.org');
        $body = self::credentials('active@example.org');

        $response = $this->login($client, $tamper(array_diff_key($body, ['ts0' => 1, 'ts' => 1, 'nonce' => 1, 'sig' => 1]) + $body));

        self::assertSame(422, $response->getStatusCode());
        self::assertSame($code, $response->toArray(false)['code']);
        self::assertArrayNotHasKey('set-cookie', $response->getHeaders(false));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_session'));
    }

    public function testAPasswordManagerMaySubmitRightAfterFetchingTheToken(): void
    {
        $client = $this->https();
        self::staff('anna@example.org');
        $token = $client->request('GET', '/api/forms/token?form=login')->toArray();

        $this->login($client, ['email' => 'anna@example.org', 'password' => self::PASSWORD, 'hp' => ''] + $token);

        self::assertResponseStatusCodeSame(200);
    }

    public function testMeNeedsASessionAndIsNeverCached(): void
    {
        $client = $this->https();
        $anonymous = $client->request('GET', '/api/me');

        self::assertSame(401, $anonymous->getStatusCode());
        self::assertSame('{"type":"about:blank","title":"Unauthorized","status":401,"detail":"Authentication is required for this resource."}', $anonymous->getContent(false));
        self::assertStringContainsString('no-store', $anonymous->getHeaders(false)['cache-control'][0]);

        $id = self::staff('anna@example.org');
        $this->login($client, self::credentials('anna@example.org'));
        $me = $client->request('GET', '/api/me');

        self::assertResponseStatusCodeSame(200);
        self::assertStringContainsString('no-store', $me->getHeaders()['cache-control'][0]);
        self::assertSame([
            'id', 'email', 'displayName', 'locale', 'profiles', 'permissions', 'localeChosen', 'modules', 'version', 'emailChangePending', 'accountEntries',
        ], array_keys($me->toArray()));
        self::assertSame($id, $me->toArray()['id']);
        self::assertSame(['ROLE_ADMIN'], $me->toArray()['profiles']);
        self::assertContains('users.invite', $me->toArray()['permissions']);
        self::assertContains('me.email', $me->toArray()['permissions']);
    }

    public function testLogoutEndsTheSessionOnTheServer(): void
    {
        $client = $this->https();
        self::staff('anna@example.org');
        $cookie = $this->cookieValue($this->sessionCookie($this->login($client, self::credentials('anna@example.org'))));

        $response = $client->request('POST', '/api/logout', ['headers' => ['Origin' => self::ORIGIN, 'Content-Type' => 'application/json'], 'body' => '{}']);

        self::assertSame(204, $response->getStatusCode());
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_session WHERE sess_id = ?', [$cookie]));
        // The old cookie, replayed after the browser dropped it: the server no longer knows it.
        $client->getKernelBrowser()->getCookieJar()->set(new \Symfony\Component\BrowserKit\Cookie(self::COOKIE, $cookie, null, '/', 'localhost', true));
        self::assertSame(401, $client->request('GET', '/api/me')->getStatusCode());
    }

    public function testLogoutIsAMutationOnly(): void
    {
        $this->https()->request('GET', '/api/logout');

        self::assertResponseStatusCodeSame(405);
    }

    public function testTheSecurityLogNamesTheUserButNoSecret(): void
    {
        $client = $this->https();
        $password = 'canary-password-7f3a';
        $id = self::staff('canary-7f3a@example.org');
        self::db()->executeStatement('UPDATE app_user SET password_hash = ? WHERE id = ?', [password_hash($password, \PASSWORD_ARGON2ID), $id]);
        $events = [];
        $text = '';
        // The client resets the services after every request, the log handler included: collect after each one.
        $collect = static function () use (&$events, &$text): void {
            $handler = self::getContainer()->get('monolog.handler.main');
            self::assertInstanceOf(TestHandler::class, $handler);

            foreach ($handler->getRecords() as $record) {
                $text .= $record->message . json_encode([$record->context, $record->extra]) . "\n";

                if ('security' === $record->channel && isset($record->context['event'])) {
                    $events[] = [$record->context['event'], $record->context['result'], $record->context['userId']];
                }
            }
            $handler->clear();
        };

        $success = self::credentials('canary-7f3a@example.org', $password);
        $session = $this->cookieValue($this->sessionCookie($this->login($client, $success)));
        $collect();
        $client->request('GET', '/api/me');
        $collect();
        $this->login($client, self::credentials('canary-7f3a@example.org', 'canary-wrong-7f3a'));
        $collect();
        $this->login($client, self::credentials('canary-unknown-7f3a@example.org', $password));
        $collect();
        $client->request('POST', '/api/logout', ['headers' => ['Origin' => self::ORIGIN, 'Content-Type' => 'application/json'], 'body' => '{}']);
        $collect();

        self::assertSame([['login', 'success', $id], ['login', 'failure', $id], ['login', 'failure', 'unknown'], ['logout', 'success', $id]], $events);

        foreach ([$password, 'canary-wrong-7f3a', $success['sig'], $success['nonce'], $session, 'canary-7f3a@example.org', 'canary-unknown-7f3a'] as $secret) {
            self::assertIsString($secret);
            self::assertStringNotContainsString($secret, $text);
        }
    }

    private function https(): Client
    {
        return self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
    }

    /** @param array<string, mixed> $body */
    private function login(Client $client, array $body): ResponseInterface
    {
        return $client->request('POST', '/api/login', ['headers' => ['Origin' => self::ORIGIN, 'Content-Type' => 'application/json'], 'json' => $body]);
    }

    private function sessionCookie(ResponseInterface $response): string
    {
        foreach ($response->getHeaders(false)['set-cookie'] ?? [] as $header) {
            if (str_starts_with($header, self::COOKIE . '=')) {
                return $header;
            }
        }

        self::fail('No session cookie was set.');
    }

    private function cookieValue(string $header): string
    {
        return explode(';', substr($header, \strlen(self::COOKIE) + 1), 2)[0];
    }
}
