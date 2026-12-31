<?php

declare(strict_types=1);

namespace App\Tests\Functional\Shared;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Domain\Profile;
use App\Tests\Support\ProbeKernel;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;

/**
 * The CSRF matrix of R-95-38 against a probe admin mutation and against /api/login (passing the listener there means
 * the sign-in itself answers: 422 for a body without a form token). In tests APP_PUBLIC_BASE_URL is http://localhost and
 * APP_TRUSTED_ORIGINS https://localhost:10210. The probe declares `me.read`: the rows that must reach it run with a staff
 * session, the refused rows without one (the listener answers before the firewall).
 */
#[Group('critical')]
final class CsrfMatrixTest extends ApiTestCase
{
    use StaffAccounts;

    private const string OWN = 'http://localhost';

    private const array PROBLEM = ['type' => 'about:blank', 'title' => 'Forbidden', 'status' => 403, 'detail' => 'Access to this resource is not allowed.'];

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    /** @return iterable<string, array{string}> */
    public static function guardedRoutes(): iterable
    {
        yield 'register' => ['/api/account/register'];

        yield 'confirm' => ['/api/account/confirm'];

        yield 'confirm check' => ['/api/account/confirm/check'];

        yield 'admin probe' => [ProbeKernel::ROUTE_ADMIN_MUTATION];

        yield 'login' => ['/api/login'];

        yield 'password confirmation' => ['/api/login/confirm'];

        yield 'logout' => ['/api/logout'];

        yield 'own account' => ['/api/me'];

        yield 'own password' => ['/api/me/change-password'];

        yield 'own email' => ['/api/me/email'];

        yield 'email check' => ['/api/account/email/account/check'];

        yield 'email confirmation' => ['/api/account/email/admin/confirm'];

        yield 'telemetry' => ['/api/telemetry'];

        yield 'account root' => ['/api/account'];

        yield 'account descendant' => ['/api/account/_probe'];
    }

    /** @return iterable<string, array{string, array<string, string>, bool}> */
    public static function refusedRows(): iterable
    {
        foreach (self::guardedRoutes() as $name => [$path]) {
            yield $name . ': foreign origin' => [$path, ['Origin' => 'https://evil.example', 'Content-Type' => 'application/json'], true];

            yield $name . ': missing origin' => [$path, ['Content-Type' => 'application/json'], false];

            yield $name . ': sibling subdomain' => [$path, ['Origin' => 'http://admin.localhost', 'Content-Type' => 'application/json'], true];

            yield $name . ': other port of the same host' => [$path, ['Origin' => 'http://localhost:8080', 'Content-Type' => 'application/json'], true];

            yield $name . ': origin "null"' => [$path, ['Origin' => 'null', 'Content-Type' => 'application/json'], false];

            yield $name . ': text/plain' => [$path, ['Origin' => self::OWN, 'Content-Type' => 'text/plain'], false];

            yield $name . ': urlencoded' => [$path, ['Origin' => self::OWN, 'Content-Type' => 'application/x-www-form-urlencoded'], false];

            yield $name . ': multipart' => [$path, ['Origin' => self::OWN, 'Content-Type' => 'multipart/form-data; boundary=x'], false];

            yield $name . ': no content type' => [$path, ['Origin' => self::OWN], false];
        }
    }

    /** @param array<string, string> $headers */
    #[DataProvider('refusedRows')]
    public function testARefusedRowAnswers403BeforeTheBodyIsDecoded(string $path, array $headers, bool $foreign): void
    {
        foreach (['POST', 'PUT', 'PATCH', 'DELETE'] as $method) {
            // A malformed body: a controller or deserializer would answer 400; the listener answers 403 first.
            $response = self::createClient()->request($method, $path, ['headers' => $headers + ['Accept' => 'application/json', 'Cookie' => 'PHPSESSID=canary-cookie'], 'body' => '{"broken":']);

            self::assertResponseStatusCodeSame(403, $method);
            self::assertResponseHeaderSame('content-type', 'application/problem+json');
            $body = $response->getContent(false);
            $expected = self::PROBLEM + ($foreign ? ['code' => 'origin_refused', 'origin' => self::OWN] : []);
            self::assertSame($expected, json_decode($body, true, flags: \JSON_THROW_ON_ERROR));
            self::assertStringNotContainsString('evil', $body);
            self::assertStringNotContainsString('canary', $body);
        }
    }

    public function testSameOriginJsonPassesToTheController(): void
    {
        $client = $this->signedIn(self::createClient());

        foreach (['POST', 'PUT', 'PATCH', 'DELETE'] as $method) {
            foreach (['application/json', 'application/json; charset=utf-8', 'application/merge-patch+json'] as $type) {
                $response = $client->request($method, ProbeKernel::ROUTE_ADMIN_MUTATION, ['headers' => ['Origin' => self::OWN, 'Content-Type' => $type], 'body' => '{}']);
                self::assertSame(['mutated' => true], $response->toArray(), $method . ' ' . $type);
            }
        }

        // Passed the listener: the probe itself refuses the malformed body.
        $client->request('POST', ProbeKernel::ROUTE_ADMIN_MUTATION, ['headers' => ['Origin' => self::OWN, 'Content-Type' => 'application/json'], 'body' => '{"broken":']);
        self::assertResponseStatusCodeSame(400);
        $client->request('POST', '/api/login', ['headers' => ['Origin' => self::OWN, 'Content-Type' => 'application/json'], 'body' => '{}']);
        self::assertResponseStatusCodeSame(422);
    }

    /** @return iterable<string, array{string}> */
    public static function encodedPaths(): iterable
    {
        yield 'API prefix' => ['/%61pi/login'];

        yield 'admin segment' => ['/api/%61dmin/_probe'];

        yield 'path separator' => ['/api%2Flogin'];

        yield 'account segment' => ['/api/%61ccount/_probe'];
    }

    #[DataProvider('encodedPaths')]
    public function testThePercentEncodedPathIsGuardedLikeThePlainOne(string $path): void
    {
        // HttpClient normalizes unreserved URI characters; BrowserKit preserves the encoded request target.
        $browser = self::createClient()->getKernelBrowser();
        $browser->request('POST', $path, server: ['HTTP_ORIGIN' => 'https://evil.example', 'CONTENT_TYPE' => 'application/json', 'HTTP_ACCEPT' => 'application/json'], content: '{"broken":');
        $response = $browser->getResponse();

        self::assertSame($path, $browser->getRequest()->getPathInfo());
        self::assertSame(403, $response->getStatusCode());
        self::assertSame('application/problem+json', $response->headers->get('Content-Type'));
        $body = json_decode((string) $response->getContent(), true, flags: \JSON_THROW_ON_ERROR);
        self::assertSame(self::PROBLEM + ['code' => 'origin_refused', 'origin' => self::OWN], $body);
        self::assertFalse($response->headers->has('Set-Cookie'));
    }

    public function testOnlyTheConfiguredOriginsPassNeverOneDerivedFromTheRequest(): void
    {
        // APP_TRUSTED_ORIGINS names the second entry point (Caddy at https://localhost:10210 next to the nginx port).
        foreach (['http://localhost:10200' => self::OWN, 'https://localhost:10210' => 'https://localhost:10210'] as $arrivedAt => $origin) {
            $response = $this->signedIn(self::createClient([], ['base_uri' => $arrivedAt]))->request('POST', ProbeKernel::ROUTE_ADMIN_MUTATION, ['headers' => ['Origin' => $origin, 'Content-Type' => 'application/json'], 'body' => '{}']);
            self::assertSame(['mutated' => true], $response->toArray(), $arrivedAt);
        }

        // Another port, another scheme and another host are refused even when the Origin names the URL the request
        // arrived at (a page on that port, a rebound host name).
        foreach (['https://localhost:10999', 'https://localhost', 'http://localhost:10210', 'http://evil.example'] as $arrivedAt) {
            $this->signedIn(self::createClient([], ['base_uri' => $arrivedAt]))->request('POST', ProbeKernel::ROUTE_ADMIN_MUTATION, ['headers' => ['Origin' => $arrivedAt, 'Content-Type' => 'application/json'], 'body' => '{}']);
            self::assertResponseStatusCodeSame(403, $arrivedAt);
        }
    }

    public function testGetAndHeadAreNeverTreatedAsMutations(): void
    {
        $client = $this->signedIn(self::createClient());

        foreach (['GET', 'HEAD'] as $method) {
            $response = $client->request($method, ProbeKernel::ROUTE_ADMIN_MUTATION, ['headers' => ['Origin' => 'https://evil.example', 'Content-Type' => 'text/plain']]);
            self::assertResponseStatusCodeSame(200, $method);

            if ('GET' === $method) {
                self::assertSame(['mutated' => false], $response->toArray());
            }
        }
    }

    public function testACorsPreflightFromAForeignOriginGetsNoCredentials(): void
    {
        foreach (['https://evil.example', self::OWN] as $origin) {
            $response = self::createClient()->request('OPTIONS', ProbeKernel::ROUTE_ADMIN_MUTATION, ['headers' => ['Origin' => $origin, 'Access-Control-Request-Method' => 'POST', 'Access-Control-Request-Headers' => 'content-type']]);
            self::assertArrayNotHasKey('access-control-allow-credentials', $response->getHeaders(false), $origin);
        }

        $response = $this->signedIn(self::createClient())->request('POST', ProbeKernel::ROUTE_ADMIN_MUTATION, ['headers' => ['Origin' => self::OWN, 'Content-Type' => 'application/json'], 'body' => '{}']);
        self::assertSame(200, $response->getStatusCode());
        self::assertArrayNotHasKey('access-control-allow-credentials', $response->getHeaders(false));
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ProbeKernel('test', false);
    }

    /** One staff account per test; every client gets its own session of it. */
    private function signedIn(Client $client): Client
    {
        $id = self::db()->fetchOne('SELECT id FROM app_user WHERE email = ?', ['csrf@example.org']);
        self::signInAs($client, \is_string($id) ? $id : self::staff('csrf@example.org', profiles: [Profile::Editorial]));

        return $client;
    }
}
