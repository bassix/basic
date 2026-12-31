<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Tests\Support\InvitedAccounts;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * The read-only `POST /api/invitations/check`: a usable link is 204, every dead link the same 410 as the acceptance, and
 * nothing is ever consumed or written, so the page can show "invalid or expired" before a password is typed.
 */
#[Group('critical')]
final class InvitationCheckTest extends ApiTestCase
{
    use InvitedAccounts;
    use StaffAccounts;

    private const string GONE = '{"type":"about:blank","title":"Gone","status":410,"detail":"This link is invalid or has expired.","code":"link_invalid"}';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testAUsableLinkIs204AndNothingIsConsumed(): void
    {
        $client = $this->https();
        [$id, $token] = self::invite('eve@example.org');
        $before = $this->state($id);

        for ($i = 0; $i < 3; ++$i) {
            $response = $this->check($client, ['token' => $token]);
            self::assertSame(204, $response->getStatusCode());
            self::assertSame('', $response->getContent());
            self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
        }
        self::assertSame($before, $this->state($id));
    }

    /** @return iterable<string, array{string}> */
    public static function deadLinks(): iterable
    {
        yield 'expired' => ["UPDATE invitation SET expires_at = '2031-03-04 10:00:00'"];

        yield 'revoked' => ["UPDATE invitation SET revoked_at = '2031-03-04 09:00:00'"];

        yield 'already accepted' => ["UPDATE invitation SET accepted_at = '2031-03-04 09:00:00'"];

        yield 'replaced by a profile change' => ['UPDATE app_user SET security_version = 2'];

        yield 'account active' => ["UPDATE app_user SET status = 'active'"];

        yield 'account deactivated' => ["UPDATE app_user SET status = 'deactivated'"];

        yield 'unknown token' => ["UPDATE invitation SET token_hash = '" . str_repeat('0', 64) . "'"];
    }

    #[DataProvider('deadLinks')]
    public function testADeadLinkIsTheNeutral410AndChangesNothing(string $change): void
    {
        $client = $this->https();
        [$id, $token] = self::invite('eve@example.org');
        self::db()->executeStatement($change);
        $before = $this->state($id);

        $response = $this->check($client, ['token' => $token]);

        self::assertSame(410, $response->getStatusCode());
        self::assertSame(self::GONE, $response->getContent(false));
        self::assertSame($before, $this->state($id));
    }

    /** @return iterable<string, array{array<string, mixed>, int}> */
    public static function badBodies(): iterable
    {
        yield 'no token' => [['token' => null], 410];

        yield 'number' => [['token' => 42], 410];

        yield 'too long' => [['token' => 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'], 410];

        yield 'another member' => [['token' => 'x', 'password' => 'secret secret'], 422];
    }

    /** @param array<string, mixed> $body */
    #[DataProvider('badBodies')]
    public function testMalformedRequests(array $body, int $status): void
    {
        $client = $this->https();
        self::invite('eve@example.org');

        self::assertSame($status, $this->check($client, $body)->getStatusCode());
    }

    public function testItNeedsAnOriginAndHasABudgetOfItsOwn(): void
    {
        $client = $this->https();
        [, $token] = self::invite('eve@example.org');

        $client->request('POST', '/api/invitations/check', ['headers' => ['Content-Type' => 'application/json'], 'json' => ['token' => $token]]);
        self::assertResponseStatusCodeSame(403, 'No origin, no request (R-95-38).');

        for ($i = 1; $i <= 60; ++$i) {
            self::assertSame(204, $this->check($client, ['token' => $token])->getStatusCode(), 'Attempt ' . $i);
        }
        $response = $this->check($client, ['token' => $token]);

        self::assertSame([429, 'rate_limited'], [$response->getStatusCode(), $response->toArray(false)['code']]);
        self::assertGreaterThan(0, (int) $response->getHeaders(false)['retry-after'][0]);
        self::assertSame(204, $this->check($client, ['token' => $token], '198.51.100.99')->getStatusCode(), 'Another client is not affected.');
    }

    private function https(): Client
    {
        return self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
    }

    /** @param array<string, mixed> $body */
    private function check(Client $client, array $body, string $ip = '198.51.100.10'): ResponseInterface
    {
        return $client->request('POST', '/api/invitations/check', ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json', 'REMOTE_ADDR' => $ip], 'json' => $body]);
    }

    /** @return list<array<string, mixed>|false> */
    private function state(string $userId): array
    {
        return [
            self::db()->fetchAssociative('SELECT status, password_hash, security_version FROM app_user WHERE id = ?', [$userId]),
            self::db()->fetchAssociative('SELECT accepted_at, revoked_at, expires_at FROM invitation WHERE user_id = ?', [$userId]),
        ];
    }
}
