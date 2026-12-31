<?php

declare(strict_types=1);

namespace App\Tests\Functional\Shared;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;

/**
 * `X-Content-Type-Options` and `X-Frame-Options` on every answer under `/api` (R-95-33, #393): the successes of API
 * Platform carried them already, the problem responses of the security firewall (401), of the same-origin guard (403),
 * of the router (404) and of a refused body (422) did not.
 */
#[Group('critical')]
final class ApiSecurityHeadersTest extends ApiTestCase
{
    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    /** @return iterable<string, array{string, string, int, array<string, mixed>}> */
    public static function answers(): iterable
    {
        $json = ['Content-Type' => 'application/json', 'Origin' => 'http://localhost'];

        yield '200 health' => ['GET', '/api/health', 200, []];

        yield '401 security exception' => ['GET', '/api/me', 401, []];

        yield '403 no origin' => ['POST', '/api/password/check', 403, ['headers' => ['Content-Type' => 'application/json'], 'json' => ['token' => 'x']]];

        yield '404 unknown route' => ['GET', '/api/does-not-exist', 404, []];

        yield '422 another member' => ['POST', '/api/invitations/check', 422, ['headers' => $json, 'json' => ['token' => 'x', 'password' => 'y']]];
    }

    /** @param array<string, mixed> $options */
    #[DataProvider('answers')]
    public function testEveryApiAnswerCarriesTheSecurityHeaders(string $method, string $path, int $status, array $options): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $response = $client->request($method, $path, $options);

        self::assertSame($status, $response->getStatusCode());
        $headers = $response->getHeaders(false);

        self::assertSame(['nosniff'], $headers['x-content-type-options'] ?? null);
        self::assertSame(['deny'], array_map(strtolower(...), $headers['x-frame-options'] ?? []));
    }

    public function testAnswersOutsideApiAreLeftAlone(): void
    {
        $client = self::createClient();
        $response = $client->request('GET', '/does-not-exist', ['headers' => ['Accept' => 'application/json']]);

        self::assertSame(404, $response->getStatusCode());
        self::assertArrayNotHasKey('x-frame-options', $response->getHeaders(false));
    }
}
