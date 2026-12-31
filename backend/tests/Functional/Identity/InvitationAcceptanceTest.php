<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\AcceptInvitation;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Domain\Invitation;
use App\Core\Identity\Domain\LinkPurpose;
use App\Core\Identity\Domain\PlainPassword;
use App\Core\Shared\Infrastructure\RateLimit\DbalLimiterStorage;
use App\Tests\Support\BrokenStorage;
use App\Tests\Support\InterferingLockStore;
use App\Tests\Support\InvitedAccounts;
use App\Tests\Support\LeakedPasswordStub;
use App\Tests\Support\StaffAccounts;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\Lock\LockFactory;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * Invitation acceptance (R-32-31 steps 5 to 7, R-95-35, R-95-37, R-32-38): the anonymous `POST /api/invitations/accept`
 * sets the password of a `pending` account once, bound to purpose, expiry, revocation and security version; every refused
 * link is the same 410 and changes nothing; the password rules and the leaked-password outage leave the link usable.
 */
#[Group('critical')]
final class InvitationAcceptanceTest extends ApiTestCase
{
    use InvitedAccounts;
    use StaffAccounts;

    private const string ORIGIN = 'http://localhost';

    private const string NEW_PASSWORD = 'a fresh and long passphrase';

    private const string GONE = '{"type":"about:blank","title":"Gone","status":410,"detail":"This link is invalid or has expired.","code":"link_invalid"}';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    #[\Override]
    protected function setUp(): void
    {
        LeakedPasswordStub::reset();
    }

    #[\Override]
    protected function tearDown(): void
    {
        LeakedPasswordStub::reset();
        parent::tearDown();
    }

    public function testChecksDoNotSpendTheRedemptionBudget(): void
    {
        $client = $this->https();
        [$id, $token] = self::invite('eve@example.org');

        for ($i = 1; $i <= 11; ++$i) {
            self::assertSame(204, $client->request('POST', '/api/invitations/check', ['headers' => ['Origin' => self::ORIGIN, 'Content-Type' => 'application/json', 'REMOTE_ADDR' => '198.51.100.10'], 'json' => ['token' => $token]])->getStatusCode());
        }

        self::assertSame(204, $this->accept($client, $token)->getStatusCode(), 'Eleven checks leave the ten redemptions of the client untouched.');
        self::assertSame('active', $this->account($id)['status']);
    }

    public function testTheLinkSetsThePasswordOnceAndOpensNoSession(): void
    {
        $client = $this->https();
        [$id, $token] = self::invite('eve@example.org');

        $response = $this->accept($client, $token);

        self::assertSame(204, $response->getStatusCode());
        self::assertSame('', $response->getContent());
        self::assertArrayNotHasKey('set-cookie', $response->getHeaders());
        self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
        $row = $this->account($id);
        self::assertSame(['active', 2, 'eve@example.org', '["ROLE_EDITORIAL"]'], [$row['status'], (int) $row['security_version'], $row['email'], $row['profiles']]);
        self::assertIsString($row['password_hash']);
        self::assertStringStartsWith('$argon2id$', $row['password_hash']);
        self::assertTrue(self::getContainer()->get(PasswordHasher::class)->verify($row['password_hash'], PlainPassword::fromString(self::NEW_PASSWORD)));
        self::assertSame('2031-03-04 10:00:00', $this->invitation($id)['accepted_at']);
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_session'));

        self::assertSame(self::GONE, $this->accept($client, $token, 'another long passphrase')->getContent(false), 'A second use is 410.');
        self::assertSame($row, $this->account($id));
    }

    public function testOnlyTheKeyedHashOfTheTokenIsStored(): void
    {
        $this->https();
        [$id, $token] = self::invite('eve@example.org');

        $row = $this->invitation($id);
        $secret = self::getContainer()->getParameter('kernel.secret');
        self::assertIsString($secret);
        self::assertSame(hash_hmac('sha256', 'link|invite|' . $token, $secret), $row['token_hash']);
        self::assertSame(['invite', 1, '2031-03-06 10:00:00'], [$row['purpose'], (int) $row['security_version'], $row['expires_at']]);
        self::assertStringNotContainsString($token, (string) json_encode(self::db()->fetchAllAssociative('SELECT * FROM invitation')));
    }

    /** @return iterable<string, array{string, mixed}> */
    public static function boundMembers(): iterable
    {
        yield 'email' => ['email', 'mallory@example.org'];

        yield 'profiles' => ['profiles', ['ROLE_ADMIN']];

        yield 'displayName' => ['displayName', 'Mallory'];
    }

    #[DataProvider('boundMembers')]
    public function testAddressProfilesAndNameCannotBeSent(string $member, mixed $value): void
    {
        $client = $this->https();
        [$id, $token] = self::invite('eve@example.org');
        $before = $this->account($id);

        $response = $this->accept($client, $token, override: [$member => $value]);

        self::assertSame(422, $response->getStatusCode());
        self::assertSame('invalid_request', $response->toArray(false)['code']);
        self::assertSame($before, $this->account($id));
        self::assertNull($this->invitation($id)['accepted_at']);
    }

    /** @return iterable<string, array{string}> */
    public static function deadLinks(): iterable
    {
        yield 'expired' => ["UPDATE invitation SET expires_at = '2031-03-04 10:00:00'"];

        yield 'revoked' => ["UPDATE invitation SET revoked_at = '2031-03-04 09:00:00'"];

        yield 'already accepted' => ["UPDATE invitation SET accepted_at = '2031-03-04 09:00:00'"];

        yield 'security version moved on' => ['UPDATE app_user SET security_version = 2'];

        yield 'account active' => ["UPDATE app_user SET status = 'active', password_hash = 'kept-hash'"];

        yield 'account deactivated' => ["UPDATE app_user SET status = 'deactivated'"];

        yield 'unknown token' => ["UPDATE invitation SET token_hash = '" . str_repeat('0', 64) . "'"];
    }

    #[DataProvider('deadLinks')]
    public function testADeadLinkIsTheSame410AndChangesNothing(string $change): void
    {
        $client = $this->https();
        [$id, $token] = self::invite('eve@example.org');
        self::db()->executeStatement($change);
        $before = [$this->account($id), $this->invitation($id)];

        $response = $this->accept($client, $token);

        self::assertSame(410, $response->getStatusCode());
        self::assertSame(self::GONE, $response->getContent(false));
        self::assertSame($before, [$this->account($id), $this->invitation($id)]);
        self::assertSame([], LeakedPasswordStub::$requested, 'A dead link never reaches the password check.');
    }

    public function testAResetTokenCannotRedeemAnInvitation(): void
    {
        $client = $this->https();
        // The record holds the hash the reset purpose gives this raw token: the invite purpose never finds it.
        [$id, $token] = self::invite('eve@example.org', purpose: LinkPurpose::Reset);

        self::assertSame(self::GONE, $this->accept($client, $token)->getContent(false));
        self::assertSame('pending', $this->account($id)['status']);
    }

    /** @return iterable<string, array{mixed}> */
    public static function malformedTokens(): iterable
    {
        yield 'missing' => [null];

        yield 'number' => [42];

        yield 'too long' => [str_repeat('a', 44)];

        yield 'line break' => [str_repeat('a', 42) . "\n"];
    }

    #[DataProvider('malformedTokens')]
    public function testAMalformedTokenIs410WithoutALookup(mixed $token): void
    {
        $client = $this->https();
        [$id] = self::invite('eve@example.org');

        self::assertSame(410, $this->accept($client, $token)->getStatusCode());
        self::assertSame('pending', $this->account($id)['status']);
    }

    public function testThePasswordRulesLeaveTheLinkUsable(): void
    {
        $client = $this->https();
        [$id, $token] = self::invite('eve@example.org');

        $response = $this->accept($client, $token, 'short');
        self::assertSame(422, $response->getStatusCode());
        self::assertSame([['field' => 'password', 'code' => 'too_short']], $response->toArray(false)['violations']);

        LeakedPasswordStub::$answers = [LeakedPasswordStub::timeout(), LeakedPasswordStub::timeout()];
        $response = $this->accept($client, $token);
        self::assertSame(422, $response->getStatusCode());
        self::assertSame('password_check_unavailable', $response->toArray(false)['code']);
        self::assertSame(['pending', null], [$this->account($id)['status'], $this->account($id)['password_hash']]);
        self::assertNull($this->invitation($id)['accepted_at']);

        self::assertSame(204, $this->accept($client, $token)->getStatusCode(), 'The same link works once the service answers.');
    }

    public function testARevocationThatTakesTheAccountLockFirstStopsTheAcceptance(): void
    {
        $client = $this->https();
        [$id, $token] = self::invite('eve@example.org');
        $client->getKernelBrowser()->disableReboot();
        // Between the first check and the locked re-check a revocation commits under the same account lock.
        $store = new InterferingLockStore(AcceptInvitation::lockKey($id), static function () use ($id): void {
            self::db()->executeStatement("UPDATE invitation SET revoked_at = '2031-03-04 10:00:00' WHERE user_id = ?", [$id]);
        });
        self::getContainer()->set('app.limiter_lock_factory', new LockFactory($store));

        self::assertSame(self::GONE, $this->accept($client, $token)->getContent(false));
        self::assertSame(1, $store->acquired);
        self::assertSame(['pending', null], [$this->account($id)['status'], $this->account($id)['password_hash']]);
    }

    public function testTheEleventhAttemptFromOneClientWithinAnHourIs429(): void
    {
        $client = $this->https();
        [, $token] = self::invite('eve@example.org');
        $wrong = str_repeat('x', 43);

        for ($i = 1; $i <= 10; ++$i) {
            self::assertSame(410, $this->accept($client, $wrong)->getStatusCode(), 'Attempt ' . $i);
        }
        $response = $this->accept($client, $token);

        self::assertSame(429, $response->getStatusCode());
        self::assertSame('rate_limited', $response->toArray(false)['code']);
        self::assertGreaterThan(0, (int) $response->getHeaders(false)['retry-after'][0]);
        self::assertSame(204, $this->accept($client, $token, ip: '198.51.100.99')->getStatusCode(), 'Another client is not affected.');
    }

    public function testABrokenLimiterStoreRefusesWith503BeforeTheToken(): void
    {
        $client = $this->https();
        [$id, $token] = self::invite('eve@example.org');
        self::getContainer()->set(DbalLimiterStorage::class, new BrokenStorage(BrokenStorage::READS));

        $response = $this->accept($client, $token);

        self::assertSame(503, $response->getStatusCode());
        self::assertSame('store_unavailable', $response->toArray(false)['code']);
        self::assertSame('pending', $this->account($id)['status']);
    }

    /** @return iterable<string, array{string, int, string}> */
    public static function guardFailures(): iterable
    {
        yield 'honeypot' => ['honeypot', 410, 'link_invalid'];

        yield 'form token of the login' => ['login token', 422, 'token_invalid'];

        yield 'no form token' => ['no token', 422, 'token_invalid'];
    }

    #[DataProvider('guardFailures')]
    public function testHoneypotAndFormTokenComeFirst(string $case, int $status, string $code): void
    {
        $client = $this->https();
        [$id, $token] = self::invite('eve@example.org');

        $response = match ($case) {
            'honeypot'    => $this->accept($client, $token, override: ['hp' => 'filled']),
            'login token' => $this->accept($client, $token, override: self::forge(self::now(), self::now(), 'login')),
            default       => $this->accept($client, $token, drop: ['ts0', 'ts', 'nonce', 'sig']),
        };

        self::assertSame([$status, $code], [$response->getStatusCode(), $response->toArray(false)['code']]);
        self::assertSame('pending', $this->account($id)['status']);
    }

    public function testOpeningOrProbingTheEndpointConsumesNothing(): void
    {
        $client = $this->https();
        [$id, $token] = self::invite('eve@example.org');

        foreach (['GET', 'HEAD'] as $method) {
            $client->request($method, '/api/invitations/accept?token=' . $token);
            self::assertResponseStatusCodeSame(405);
        }
        $client->request('POST', '/api/invitations/accept', ['headers' => ['Content-Type' => 'application/json'], 'json' => $this->body($token)]);
        self::assertResponseStatusCodeSame(403, 'No origin, no write (R-95-38).');

        self::assertSame('pending', $this->account($id)['status']);
        self::assertNull($this->invitation($id)['accepted_at']);
    }

    public function testNoLogLineCarriesTheTokenOrThePassword(): void
    {
        $client = $this->https();
        [$id, $token] = self::invite('eve@example.org');
        $text = '';
        $events = [];
        $collect = static function () use (&$text, &$events): void {
            $handler = self::getContainer()->get('monolog.handler.main');
            self::assertInstanceOf(TestHandler::class, $handler);

            foreach ($handler->getRecords() as $record) {
                $text .= $record->message . json_encode([$record->context, $record->extra]) . "\n";

                if ('invitation_accepted' === ($record->context['event'] ?? null)) {
                    $events[] = [$record->channel, $record->context['result'], $record->context['reason'] ?? null, $record->context['userId']];
                }
            }
            $handler->clear();
        };

        $this->accept($client, $token);
        $collect();
        $this->accept($client, $token);
        $collect();

        self::assertSame([['security', 'success', null, $id], ['security', 'failure', 'accepted', $id]], $events);

        foreach ([$token, self::NEW_PASSWORD, 'eve@example.org'] as $secret) {
            self::assertStringNotContainsString($secret, $text);
        }
    }

    public function testTheMigratedTableMatchesTheXmlMapping(): void
    {
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $connection = $em->getConnection();
        $schemaManager = $connection->createSchemaManager();
        $expected = new SchemaTool($em)->getSchemaFromMetadata([$em->getClassMetadata(Invitation::class)])->getTable('invitation');
        $actual = $schemaManager->introspectTableByUnquotedName('invitation');

        self::assertTrue($schemaManager->createComparator()->compareTables($actual, $expected)->isEmpty(), 'The migrated table invitation differs from the mapping.');
    }

    private function https(): Client
    {
        return self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
    }

    /**
     * @param array<string, mixed> $override
     * @param list<string>         $drop
     *
     * @return array<string, mixed>
     */
    private function body(mixed $token, string $password = self::NEW_PASSWORD, array $override = [], array $drop = []): array
    {
        $now = self::now();

        return array_diff_key($override + ['token' => $token, 'password' => $password, 'hp' => ''] + self::forge($now, $now, 'invite'), array_flip($drop));
    }

    /**
     * @param array<string, mixed> $override
     * @param list<string>         $drop
     */
    private function accept(Client $client, mixed $token, string $password = self::NEW_PASSWORD, array $override = [], array $drop = [], string $ip = '198.51.100.10'): ResponseInterface
    {
        return $client->request('POST', '/api/invitations/accept', ['headers' => ['Origin' => self::ORIGIN, 'Content-Type' => 'application/json', 'REMOTE_ADDR' => $ip], 'json' => $this->body($token, $password, $override, $drop)]);
    }

    /** @return array<string, mixed> */
    private function account(string $id): array
    {
        $row = self::db()->fetchAssociative('SELECT email, profiles, status, password_hash, security_version FROM app_user WHERE id = ?', [$id]);
        self::assertIsArray($row);

        return $row;
    }

    /** @return array<string, mixed> */
    private function invitation(string $userId): array
    {
        $row = self::db()->fetchAssociative('SELECT purpose, token_hash, expires_at, security_version, accepted_at, revoked_at FROM invitation WHERE user_id = ?', [$userId]);
        self::assertIsArray($row);

        return $row;
    }
}
