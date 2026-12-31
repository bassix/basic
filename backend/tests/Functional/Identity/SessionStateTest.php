<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\Users;
use App\Core\Identity\Domain\Profile;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\BrowserKit\Cookie;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * R-32-15: `GET /api/session` tells the website who is signed in. A visitor costs no session and no cookie; a valid
 * session names the person and nothing else; a session that the security version or a deactivation ended counts as
 * ended here as well. The requests go over https so the client sends the `Secure` cookie back.
 */
#[Group('critical')]
final class SessionStateTest extends ApiTestCase
{
    use StaffAccounts;

    private const string ORIGIN = 'http://localhost';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testAVisitorIsToldNoWithoutASessionOrACookie(): void
    {
        $client = $this->https();
        $users = self::createMock(Users::class);
        $users->expects(self::never())->method('byId');
        $users->expects(self::never())->method('byEmail');
        self::getContainer()->set(Users::class, $users);

        $response = $client->request('GET', '/api/session');

        self::assertSame([200, '{"authenticated":false}'], [$response->getStatusCode(), $response->getContent()]);
        self::assertResponseHeaderSame('content-type', 'application/json');
        self::assertArrayNotHasKey('set-cookie', $response->getHeaders());
        self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_session'), 'No session was started.');
    }

    /** @return iterable<string, array{string, string}> */
    public static function protectedReads(): iterable
    {
        yield 'own account' => ['GET', '/api/me'];

        yield 'own devices' => ['GET', '/api/me/devices'];

        yield 'admin users' => ['GET', '/api/admin/users'];

        yield 'account headers' => ['HEAD', '/api/me'];
    }

    #[DataProvider('protectedReads')]
    public function testAnonymousProtectedReadsStartNoSessionOrCookie(string $method, string $path): void
    {
        $client = $this->https();
        $response = $client->request($method, $path);

        self::assertSame(401, $response->getStatusCode());
        self::assertResponseHeaderSame('content-type', 'application/problem+json');
        self::assertArrayNotHasKey('set-cookie', $response->getHeaders(false));
        self::assertStringContainsString('no-store', $response->getHeaders(false)['cache-control'][0]);
        self::assertSame([], $client->getKernelBrowser()->getCookieJar()->all());
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_session'), 'No session was started.');
    }

    public function testAValidSessionNamesThePersonAndNothingElse(): void
    {
        $client = $this->https();
        $id = self::staff('anna@example.org', profiles: [Profile::Contact]);
        $this->signIn($client);

        $unnamed = $client->request('GET', '/api/session');

        self::assertSame(200, $unnamed->getStatusCode());
        self::assertSame('{"authenticated":true,"displayName":null}', $unnamed->getContent(), 'No profile, no permission, no id.');
        self::assertStringContainsString('no-store', $unnamed->getHeaders()['cache-control'][0]);

        self::db()->executeStatement('UPDATE app_user SET display_name = ? WHERE id = ?', ['Anna', $id]);
        self::assertSame(['authenticated' => true, 'displayName' => 'Anna'], $client->request('GET', '/api/session')->toArray());
    }

    /** @return iterable<string, array{string}> */
    public static function accessChanges(): iterable
    {
        yield 'security version raised' => ['UPDATE app_user SET security_version = security_version + 1 WHERE id = ?'];

        yield 'account deactivated' => ["UPDATE app_user SET status = 'deactivated' WHERE id = ?"];

        yield 'account deleted' => ['DELETE FROM app_user WHERE id = ?'];
    }

    #[DataProvider('accessChanges')]
    public function testAnAccessChangeEndsTheSessionHereAsEverywhere(string $change): void
    {
        $client = $this->https();
        $id = self::staff('anna@example.org');
        $this->signIn($client);
        self::assertTrue($client->request('GET', '/api/session')->toArray()['authenticated']);

        self::db()->executeStatement($change, [$id]);
        $response = $client->request('GET', '/api/session');

        self::assertSame([200, '{"authenticated":false}'], [$response->getStatusCode(), $response->getContent()]);
        self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_session'), 'The session of the account is gone.');
    }

    public function testASignOutTurnsTheAnswerBack(): void
    {
        $client = $this->https();
        self::staff('anna@example.org');
        $this->signIn($client);

        self::assertSame(204, $client->request('POST', '/api/logout', ['headers' => ['Origin' => self::ORIGIN, 'Content-Type' => 'application/json'], 'body' => '{}'])->getStatusCode());

        self::assertSame('{"authenticated":false}', $client->request('GET', '/api/session')->getContent());
    }

    public function testACookieOfNoSessionStartsNone(): void
    {
        $client = $this->https();
        $client->getKernelBrowser()->getCookieJar()->set(new Cookie(LoginTest::COOKIE, str_repeat('a', 32), null, '/', 'localhost', true));

        $response = $client->request('GET', '/api/session');

        self::assertSame([200, '{"authenticated":false}'], [$response->getStatusCode(), $response->getContent()]);
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_session'), 'A planted id gets no row.');
    }

    public function testErrorsAndWritesAreNeverStored(): void
    {
        $client = $this->https();

        foreach (['POST', 'PUT', 'PATCH', 'DELETE'] as $method) {
            $response = $client->request($method, '/api/session', ['headers' => ['Origin' => self::ORIGIN, 'Content-Type' => 'application/json'], 'body' => '{}']);

            self::assertSame(405, $response->getStatusCode(), $method);
            self::assertStringContainsString('no-store', $response->getHeaders(false)['cache-control'][0], $method);
        }
    }

    private function https(): Client
    {
        return self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
    }

    private function signIn(Client $client): ResponseInterface
    {
        $response = $client->request('POST', '/api/login', ['headers' => ['Origin' => self::ORIGIN, 'Content-Type' => 'application/json'], 'json' => self::credentials('anna@example.org')]);
        self::assertSame(200, $response->getStatusCode());

        return $response;
    }
}
