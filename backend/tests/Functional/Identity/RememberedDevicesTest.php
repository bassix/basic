<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Domain\Profile;
use App\Tests\Support\IssuedCookie;
use App\Tests\Support\StaffAccounts;
use Doctrine\DBAL\ParameterType;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Contracts\HttpClient\ResponseInterface;

/** The real firewall, cookie protocol and revocation boundary, not framework internals. */
final class RememberedDevicesTest extends ApiTestCase
{
    use StaffAccounts;
    use \App\Tests\Support\InvitedAccounts;
    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testRememberedSignInUsesHashedTokensAndRequiresPasswordOnlyOnce(): void
    {
        $client = $this->client();
        self::staff('remember@example.org');
        $response = $this->post($client, '/api/login', self::credentials('remember@example.org', override: ['remember' => true]));
        $this->assertStatus($client, 200);
        $cookie = $client->getKernelBrowser()->getCookieJar()->get('__Host-bx_remember');
        self::assertNotNull($cookie);
        self::assertTrue($cookie->isSecure());
        self::assertTrue($cookie->isHttpOnly());
        $listed = $client->request('GET', '/api/me/devices')->toArray()['items'];
        self::assertSame('Chrome · macOS', $listed[0]['label']);
        self::assertSame(IssuedCookie::expires($response, '__Host-bx_remember'), strtotime($listed[0]['rememberedUntil']));
        self::assertSame('strict', $cookie->getSameSite());
        $stored = (string) self::db()->fetchOne('SELECT validator_hash FROM remember_device');
        self::assertSame(1, preg_match('/^[a-f0-9]{64}\.[A-Za-z0-9_-]+$/', $stored));
        $details = \Symfony\Component\Security\Http\RememberMe\RememberMeDetails::fromRawCookie($cookie->getValue());
        [, $validator] = explode(':', $details->getValue(), 2);
        self::assertFalse(hash_equals($stored, $validator), 'The cookie validator is never stored in plaintext.');
        self::assertStringNotContainsString('validator', $response->getContent());
        $this->dropSession($client);
        $response = $client->request('GET', '/api/me');
        $this->assertStatus($client, 200);
        self::assertSame('remember@example.org', $response->toArray()['email']);
        $response = $this->post($client, '/api/admin/users/invitations', ['email' => 'bad']);
        self::assertSame(403, $response->getStatusCode());
        self::assertSame('password_confirmation_required', $response->toArray(false)['code']);
        $response = $this->post($client, '/api/login/confirm', ['password' => 'wrong password']);
        self::assertSame(422, $response->getStatusCode());
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM invitation'));
        $this->post($client, '/api/login/confirm', ['password' => self::PASSWORD]);
        $this->assertStatus($client, 204);
        $response = $this->post($client, '/api/admin/users/invitations', ['email' => 'bad']);
        self::assertSame(422, $response->getStatusCode(), 'After confirmation the controller validates, rather than the fresh gate refusing.');
        self::assertNotSame('password_confirmation_required', $response->toArray(false)['code']);
    }

    public function testSessionOnlyDevicesAndRevocationKeepTheActingDevice(): void
    {
        $client = $this->client();
        self::staff('devices@example.org');
        $this->post($client, '/api/login', self::credentials('devices@example.org'));
        $this->assertStatus($client, 200);
        self::assertNull($client->getKernelBrowser()->getCookieJar()->get('__Host-bx_remember'));
        $response = $client->request('GET', '/api/me/devices');
        $devices = $response->toArray()['items'];
        self::assertCount(1, $devices);
        self::assertTrue($devices[0]['current']);
        self::assertNull($devices[0]['rememberedUntil']);
        self::assertSame(['id', 'label', 'createdAt', 'lastUsedAt', 'rememberedUntil', 'current'], array_keys($devices[0]));
        $foreignUser = self::staff('foreign-device@example.org');
        $foreignId = \Symfony\Component\Uid\Uuid::v7()->toRfc4122();
        $now = self::getContainer()->get(\App\Core\Shared\Application\Clock::class)->now()->getTimestamp();
        self::getContainer()->get(\App\Core\Identity\Application\SignedInDevices::class)->add(new \App\Core\Identity\Application\SignedInDeviceRecord($foreignId, $foreignUser, 'Browser', $now, $now, $now + 43200, 1));
        $response = $this->post($client, '/api/me/devices/' . $foreignId . '/end', []);
        self::assertSame(404, $response->getStatusCode());
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device WHERE id = ?', [$foreignId]));
        $this->post($client, '/api/me/devices/end-others', []);
        $this->assertStatus($client, 204);
        $client->request('GET', '/api/me');
        $this->assertStatus($client, 200);
        $ended = $this->post($client, '/api/me/devices/' . $devices[0]['id'] . '/end', []);
        $this->assertStatus($client, 204);
        self::assertStringNotContainsString('__Host-bx_remember', implode("\n", $ended->getHeaders()['set-cookie'] ?? []), 'A browser without the remember cookie is sent none.');
        self::assertSame(['authenticated' => false], $client->request('GET', '/api/session')->toArray());
        $client->request('GET', '/api/me');
        $this->assertStatus($client, 401);
    }

    /**
     * Plan 31, section 5.2: `__Host-bx_remember` is cleared on device end. The answer that ends the device of this
     * browser takes the cookie of its remembered sign-in along; the end of another device leaves it alone.
     */
    public function testEndingTheDeviceOfThisBrowserClearsItsRememberCookie(): void
    {
        $client = $this->client();
        $id = self::staff('own-device@example.org');
        $this->post($client, '/api/login', self::credentials('own-device@example.org', override: ['remember' => true]));
        $this->assertStatus($client, 200);
        $jar = $client->getKernelBrowser()->getCookieJar();
        $old = clone $this->rememberedCookie($client);
        $current = $client->request('GET', '/api/me/devices')->toArray()['items'][0]['id'];
        $second = \Symfony\Component\Uid\Uuid::v7()->toRfc4122();
        $now = self::getContainer()->get(\App\Core\Shared\Application\Clock::class)->now()->getTimestamp();
        self::getContainer()->get(\App\Core\Identity\Application\SignedInDevices::class)->add(new \App\Core\Identity\Application\SignedInDeviceRecord($second, $id, 'Browser', $now, $now, $now + 43200, 1));

        $other = $this->post($client, '/api/me/devices/' . $second . '/end', []);
        self::assertSame([204, []], [$other->getStatusCode(), $other->getHeaders()['set-cookie'] ?? []]);

        $ended = $this->post($client, '/api/me/devices/' . $current . '/end', []);
        self::assertSame(204, $ended->getStatusCode());
        $cleared = array_values(array_filter($ended->getHeaders()['set-cookie'] ?? [], static fn (string $cookie): bool => str_starts_with($cookie, '__Host-bx_remember=')));
        self::assertCount(1, $cleared);
        self::assertMatchesRegularExpression('~^__Host-bx_remember=deleted; expires=[^;]+; Max-Age=0; path=/; secure; httponly; samesite=strict$~', $cleared[0]);
        self::assertLessThan(time(), strtotime((string) preg_replace('~^.*expires=([^;]+);.*$~', '$1', $cleared[0])), 'It expired in the past.');
        self::assertNull($jar->get('__Host-bx_remember'), 'The browser has dropped it.');
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device WHERE user_id = ?', [$id]));

        $jar->clear();
        $jar->set($old);
        $client->request('GET', '/api/me');
        $this->assertStatus($client, 401);
    }

    public function testRotationReplayEndsEveryDeviceAndNeverLogsTheCredential(): void
    {
        $client = $this->client();
        $id = self::staff('replay@example.org');
        $this->post($client, '/api/login', self::credentials('replay@example.org', override: ['remember' => true]));
        $jar = $client->getKernelBrowser()->getCookieJar();
        $old = clone ($jar->get('__Host-bx_remember') ?? throw new \LogicException('Missing test cookie.'));
        self::db()->executeStatement('UPDATE remember_device SET token_used_at = ? WHERE user_id = ?', [time() - 120, $id], [ParameterType::INTEGER, ParameterType::STRING]);
        $this->dropSession($client);
        $client->request('GET', '/api/me');
        $this->assertStatus($client, 200);
        $rotated = $this->rememberedCookie($client);
        self::assertTrue($old->getValue() !== $rotated->getValue(), 'The validator rotates on resumed use.');
        $activeSession = clone ($jar->get('__Host-bx_session') ?? throw new \LogicException('Missing session.'));
        $this->dropSession($client);
        $jar->set($old);
        $parallel = $client->request('GET', '/api/me');
        $this->assertStatus($client, 200);
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device WHERE user_id = ?', [$id]));
        self::assertFalse(str_contains(implode(';', $parallel->getHeaders()['set-cookie'] ?? []), '__Host-bx_remember'), 'The grace response never overwrites the rotated cookie.');
        $now = self::getContainer()->get(\App\Core\Shared\Application\Clock::class)->now()->getTimestamp();
        self::db()->executeStatement('UPDATE remember_device SET token_used_at = ? WHERE user_id = ?', [$now - 61, $id], [ParameterType::INTEGER, ParameterType::STRING]);
        $this->dropSession($client);
        $jar->set($old);
        $client->request('GET', '/api/me');
        $this->assertStatus($client, 401);
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device WHERE user_id = ?', [$id]));
        $logger = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(\Monolog\Handler\TestHandler::class, $logger);
        $records = json_encode($logger->getRecords(), \JSON_THROW_ON_ERROR);
        self::assertFalse(str_contains($records, $old->getValue()), 'No remembered credential enters the audit log.');
        self::assertTrue(str_contains($records, 'remember_me_theft'));
        $jar->set($activeSession);
        $client->request('GET', '/api/me');
        self::assertResponseStatusCodeSame(401, 'The session created by the newer token also ends.');

    }

    /** @return iterable<string, array{string, string}> */
    public static function entries(): iterable
    {
        yield 'a token of the administration is replayed' => ['admin', 'account'];

        yield 'a token of "My account" is replayed' => ['account', 'admin'];
    }

    /**
     * R-31-21: the theft response is scoped by entry and account. One account of the staff table can be signed in
     * through both entries; a replayed token of one entry ends the devices of that entry and leaves the other alone.
     */
    #[DataProvider('entries')]
    public function testAReplayEndsTheDevicesOfItsOwnEntryOnly(string $replayed, string $other): void
    {
        $client = $this->client();
        $id = self::staff('mixed@example.org', profiles: [Profile::Admin, Profile::Customer]);
        $jar = $client->getKernelBrowser()->getCookieJar();
        $signIn = function (string $entry) use ($client): void {
            // The clock the form tokens of this class are forged for; `now()` stays the static helper of the traits.
            $now = self::getContainer()->get(\App\Core\Shared\Application\Clock::class)->now()->getTimestamp();
            $form = self::forge($now, $now, 'account' === $entry ? 'account-login' : 'login');
            $this->post($client, '/api/login', ['email' => 'mixed@example.org', 'password' => self::PASSWORD, 'remember' => true, 'hp' => ''] + $form);
            $this->assertStatus($client, 200);
        };
        $devices = static fn (): array => array_map(intval(...), self::db()->fetchAllKeyValue('SELECT entry, COUNT(*) FROM remember_device WHERE user_id = ? GROUP BY entry ORDER BY entry', [$id]));
        $stamp = static fn (int $usedAt): int|string => self::db()->executeStatement(
            'UPDATE remember_device SET token_used_at = ? WHERE user_id = ? AND entry = ?',
            [$usedAt, $id, $replayed],
            [ParameterType::INTEGER, ParameterType::STRING, ParameterType::STRING],
        );

        // Another browser of the same person, signed in through the other entry.
        $signIn($other);
        $otherBrowser = [clone ($jar->get('__Host-bx_session') ?? throw new \LogicException('Missing session.')), clone $this->rememberedCookie($client)];
        $jar->clear();
        $signIn($replayed);
        self::assertSame(['account' => 1, 'admin' => 1], $devices());

        // The token of this browser is used once, so it rotates, and its value of before comes again after the grace period.
        $old = clone $this->rememberedCookie($client);
        $stamp(time() - 120);
        $this->dropSession($client);
        $client->request('GET', '/api/me');
        $this->assertStatus($client, 200);
        self::assertNotSame($old->getValue(), $this->rememberedCookie($client)->getValue());
        $stamp(self::getContainer()->get(\App\Core\Shared\Application\Clock::class)->now()->getTimestamp() - 61);
        $this->dropSession($client);
        $jar->set($old);
        $client->request('GET', '/api/me');
        $this->assertStatus($client, 401);

        self::assertSame([$other => 1], $devices(), 'Every device of the entry of the replayed token ended, and none of the other entry.');
        $logger = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(\Monolog\Handler\TestHandler::class, $logger);
        $thefts = array_values(array_filter($logger->getRecords(), static fn (\Monolog\LogRecord $record): bool => 'remember_me_theft' === ($record->context['event'] ?? null)));
        self::assertSame([['event' => 'remember_me_theft', 'userId' => $id, 'entry' => $replayed]], array_map(static fn (\Monolog\LogRecord $record): array => $record->context, $thefts));

        $jar->clear();
        array_map($jar->set(...), $otherBrowser);
        $client->request('GET', '/api/me');
        $this->assertStatus($client, 200);
        $this->dropSession($client);
        $client->request('GET', '/api/me');
        $this->assertStatus($client, 200);
        self::assertSame([$other => 1], $devices(), 'Its remembered sign-in still works.');
    }

    /** @return iterable<string, array{string}> */
    public static function offboarding(): iterable
    {
        yield 'password or access version' => ['UPDATE app_user SET security_version = security_version + 1 WHERE id = ?'];

        yield 'deactivated' => ["UPDATE app_user SET status = 'deactivated' WHERE id = ?"];

        yield 'trash' => ["UPDATE app_user SET status = 'trash', prior_status = 'active' WHERE id = ?"];

        yield 'pending' => ["UPDATE app_user SET status = 'pending' WHERE id = ?"];
    }

    #[DataProvider('offboarding')]
    public function testRememberedCookieCannotBypassTheCentralAccountGate(string $change): void
    {
        $client = $this->client();
        $id = self::staff('offboard@example.org');
        $this->post($client, '/api/login', self::credentials('offboard@example.org', override: ['remember' => true]));
        $this->assertStatus($client, 200);
        self::db()->executeStatement($change, [$id]);
        $this->dropSession($client);
        $client->request('GET', '/api/me');
        $this->assertStatus($client, 401);
    }

    #[TestWith(['end-others'])]
    #[TestWith(['end-other%73'])]
    public function testTheOtherDeviceIsRevokedWithoutEndingTheActingSession(string $action): void
    {
        $client = $this->client();
        self::staff('other-device@example.org');
        $this->post($client, '/api/login', self::credentials('other-device@example.org', override: ['remember' => true]));
        $jar = $client->getKernelBrowser()->getCookieJar();
        $oldSession = clone ($jar->get('__Host-bx_session') ?? throw new \LogicException('Missing session.'));
        $oldRemember = clone ($jar->get('__Host-bx_remember') ?? throw new \LogicException('Missing cookie.'));
        $jar->clear();
        $this->post($client, '/api/login', self::credentials('other-device@example.org'));
        $list = $client->request('GET', '/api/me/devices')->toArray();
        self::assertSame(2, $list['total']);
        self::assertTrue($list['items'][0]['current']);
        self::assertSame(1, \count(array_filter($list['items'], static fn (array $item): bool => true === $item['current'])));
        $client->getKernelBrowser()->request('POST', 'https://localhost/api/me/devices/' . $action, server: ['HTTP_ORIGIN' => 'http://localhost', 'CONTENT_TYPE' => 'application/json', 'HTTP_ACCEPT' => 'application/json'], content: '{}');
        $this->assertStatus($client, 204);
        $client->request('GET', '/api/me');
        $this->assertStatus($client, 200);
        $jar->clear();
        $jar->set($oldSession);
        $jar->set($oldRemember);
        $client->request('GET', '/api/me');
        $this->assertStatus($client, 401);
    }

    public function testReversiblePageTrashDoesNotPromptButPermanentDeletionDoes(): void
    {
        $client = $this->client();
        self::staff('page-trash@example.org');
        $this->post($client, '/api/login', self::credentials('page-trash@example.org', override: ['remember' => true]));
        $created = $this->post($client, '/api/admin/blog/posts', ['kind' => 'page', 'status' => 'draft', 'translations' => [['locale' => 'en', 'title' => 'Remembered page', 'slug' => 'remembered-page', 'excerpt' => '', 'bodyMarkdown' => 'Synthetic retained content']]])->toArray();
        $path = '/api/admin/blog/posts/' . $created['id'];
        $this->dropSession($client);
        $trashed = $this->post($client, $path . '/trash', ['version' => $created['version']]);
        $this->assertStatus($client, 200);
        $restored = $this->post($client, $path . '/restore', ['version' => $trashed->toArray()['version']]);
        $this->assertStatus($client, 200);
        $again = $this->post($client, $path . '/trash', ['version' => $restored->toArray()['version']]);
        $this->assertStatus($client, 200);
        $response = $client->request('DELETE', $path, ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'json' => ['version' => $again->toArray()['version']]]);
        self::assertSame(403, $response->getStatusCode());
        self::assertSame('password_confirmation_required', $response->toArray(false)['code']);
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM blog_post WHERE id = ?', [$created['id']]));
        $this->post($client, '/api/login/confirm', ['password' => self::PASSWORD]);
        $this->assertStatus($client, 204);
        $client->request('DELETE', $path, ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'json' => ['version' => $again->toArray()['version']]]);
        $this->assertStatus($client, 204);
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM blog_post WHERE id = ?', [$created['id']]));
    }

    /** @return iterable<string, array{string, string, array<string, mixed>}> */
    public static function adminRevocations(): iterable
    {
        yield 'profiles' => ['PATCH', 'profiles', ['profiles' => ['ROLE_CONTACT']]];

        yield 'deactivation' => ['POST', 'deactivate', []];

        yield 'trash' => ['POST', 'trash', []];

        yield 'end sessions' => ['POST', 'end-sessions', []];
    }

    /** @param array<string, mixed> $body */
    #[DataProvider('adminRevocations')]
    public function testTheRealAdminMutationRevokesBothTheSessionAndRememberedCookie(string $method, string $suffix, array $body): void
    {
        $client = $this->client();
        $id = self::staff('member-revoke@example.org');
        self::staff('admin-revoke@example.org');
        $this->post($client, '/api/login', self::credentials('member-revoke@example.org', override: ['remember' => true]));
        $jar = $client->getKernelBrowser()->getCookieJar();
        $remembered = clone ($jar->get('__Host-bx_remember') ?? throw new \LogicException('Missing test cookie.'));
        $session = clone ($jar->get('__Host-bx_session') ?? throw new \LogicException('Missing session.'));
        $jar->clear();
        $this->post($client, '/api/login', self::credentials('admin-revoke@example.org'));
        $response = $client->request($method, '/api/admin/users/' . $id . '/' . $suffix, ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'PATCH' === $method ? 'application/merge-patch+json' : 'application/json'], 'body' => [] === $body ? '{}' : json_encode($body, \JSON_THROW_ON_ERROR)]);
        self::assertSame(200, $response->getStatusCode());
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device WHERE user_id = ?', [$id]));
        $jar->clear();
        $jar->set($session);
        $client->request('GET', '/api/me');
        $this->assertStatus($client, 401);
        $jar->clear();
        $jar->set($remembered);
        $client->request('GET', '/api/me');
        $this->assertStatus($client, 401);
    }

    public function testUncheckedOptInCannotBeOverriddenByTheFrameworkQueryParameter(): void
    {
        $client = $this->client();
        self::staff('opt-in@example.org');
        $response = $this->post($client, '/api/login?_remember_me=true', self::credentials('opt-in@example.org', override: ['remember' => false]));
        self::assertSame(200, $response->getStatusCode());
        self::assertNull($client->getKernelBrowser()->getCookieJar()->get('__Host-bx_remember'));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device WHERE series IS NOT NULL'));
        $this->post($client, '/api/logout', []);
        $this->assertStatus($client, 204);
        $this->post($client, '/api/login', self::credentials('opt-in@example.org', override: ['remember' => ['invalid']]));
        $this->assertStatus($client, 401);
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device'));
    }

    public function testPasswordChangeKeepsOnlyANewSessionAndRevokesTheOldRememberedCookie(): void
    {
        \App\Tests\Support\LeakedPasswordStub::reset();
        $client = $this->client();
        $id = self::staff('password-device@example.org');
        $this->post($client, '/api/login', self::credentials('password-device@example.org', override: ['remember' => true]));
        $jar = $client->getKernelBrowser()->getCookieJar();
        $remembered = clone ($jar->get('__Host-bx_remember') ?? throw new \LogicException('Missing test cookie.'));
        self::getContainer()->get(\App\Core\Site\Infrastructure\Persistence\SettingsSeeder::class)->seed();
        $response = $this->post($client, '/api/me/change-password', ['currentPassword' => self::PASSWORD, 'newPassword' => 'a different synthetic test passphrase']);
        self::assertSame(204, $response->getStatusCode());
        self::assertNull($jar->get('__Host-bx_remember'));
        $client->request('GET', '/api/me');
        $this->assertStatus($client, 200);
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device WHERE user_id = ?', [$id]));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device WHERE user_id = ? AND series IS NOT NULL', [$id]));
        $jar->clear();
        $jar->set($remembered);
        $client->request('GET', '/api/me');
        $this->assertStatus($client, 401);
    }

    public function testPasswordChangeCannotRevokeAnotherAccountsDeviceBySeries(): void
    {
        \App\Tests\Support\LeakedPasswordStub::reset();
        $client = $this->client();
        self::staff('other-device@example.org');
        self::staff('changing@example.org');
        $this->post($client, '/api/login', self::credentials('other-device@example.org', override: ['remember' => true]));
        $jar = $client->getKernelBrowser()->getCookieJar();
        $other = clone $this->rememberedCookie($client);
        $details = \Symfony\Component\Security\Http\RememberMe\RememberMeDetails::fromRawCookie($other->getValue());
        [$series] = explode(':', $details->getValue(), 2);
        $forged = new \Symfony\Component\Security\Http\RememberMe\RememberMeDetails($details->getUserIdentifier(), $details->getExpires(), $series . ':invalid');
        $jar->clear();
        $this->post($client, '/api/login', self::credentials('changing@example.org'));
        $jar->set(new \Symfony\Component\BrowserKit\Cookie('__Host-bx_remember', $forged->toString(), path: '/', domain: 'localhost', secure: true));
        self::getContainer()->get(\App\Core\Site\Infrastructure\Persistence\SettingsSeeder::class)->seed();
        $this->post($client, '/api/me/change-password', ['currentPassword' => self::PASSWORD, 'newPassword' => 'a different synthetic test passphrase']);
        $this->assertStatus($client, 204);
        self::assertNull($jar->get('__Host-bx_remember'));
        $jar->clear();
        $jar->set($other);
        $restored = $client->request('GET', '/api/me');
        $this->assertStatus($client, 200);
        self::assertSame('other-device@example.org', $restored->toArray()['email']);
    }

    public function testLogoutRevokesTheRememberedCookieAndPrunesEndedDevices(): void
    {
        $client = $this->client();
        $id = self::staff('logout-replay@example.org');
        $this->post($client, '/api/login', self::credentials('logout-replay@example.org', override: ['remember' => true]));
        $old = clone $this->rememberedCookie($client);
        $this->post($client, '/api/logout', []);
        $this->assertStatus($client, 204);
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device WHERE user_id = ?', [$id]));
        $jar = $client->getKernelBrowser()->getCookieJar();
        $jar->clear();
        $jar->set($old);
        $client->request('GET', '/api/me');
        $this->assertStatus($client, 401);
        $devices = self::getContainer()->get(\App\Core\Identity\Application\SignedInDevices::class);
        $now = self::getContainer()->get(\App\Core\Shared\Application\Clock::class)->now()->getTimestamp();

        foreach (['expired' => [$now - 1, 1], 'old-version' => [$now + 3600, 0]] as $label => [$expires, $version]) {
            $devices->add(new \App\Core\Identity\Application\SignedInDeviceRecord(\Symfony\Component\Uid\Uuid::v7()->toRfc4122(), $id, $label, $now - 10, $now - 10, $expires, $version));
        }
        self::assertSame(0, $devices->countFor($id, $now), 'Ended versions are not shown as signed in.');
        $jar->clear();
        $this->post($client, '/api/login', self::credentials('logout-replay@example.org'));
        $this->assertStatus($client, 200);
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device WHERE user_id = ?', [$id]), 'Next sign-in prunes expired and stale credential records.');
    }

    /** @return iterable<string,array{string}> */
    public static function endedAccountStates(): iterable
    {
        yield 'restore' => ['restore'];

        yield 'reactivation' => ['reactivate'];

        yield 'permanent deletion' => ['purge'];
    }

    #[DataProvider('endedAccountStates')]
    public function testAccountRestorationNeverRevivesARememberedCookie(string $operation): void
    {
        $client = $this->client();
        $id = self::staff('ended-device@example.org');
        self::staff('acting-admin@example.org');
        $this->post($client, '/api/login', self::credentials('ended-device@example.org', override: ['remember' => true]));
        $old = clone $this->rememberedCookie($client);
        $jar = $client->getKernelBrowser()->getCookieJar();
        $jar->clear();
        $this->post($client, '/api/login', self::credentials('acting-admin@example.org'));
        $base = '/api/admin/users/' . $id;
        $this->post($client, $base . ('reactivate' === $operation ? '/deactivate' : '/trash'), []);
        $this->assertStatus($client, 200);

        if ('purge' === $operation) {
            $client->request('DELETE', $base, ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json']]);
        } else {
            $this->post($client, $base . '/' . $operation, []);
        }
        $this->assertStatus($client, 'purge' === $operation ? 204 : 200);
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM remember_device WHERE user_id = ?', [$id]));
        $jar->clear();
        $jar->set($old);
        $client->request('GET', '/api/me');
        $this->assertStatus($client, 401);
    }

    /** @return iterable<string,array{string,string,array<string,mixed>}> */
    public static function sensitiveWrites(): iterable
    {
        yield 'generic media bulk delete' => ['POST', '/api/admin/media/bulk', ['action' => 'delete', 'ids' => []]];

        yield 'fixed media bulk delete' => ['POST', '/api/admin/media/bulk-delete', ['ids' => []]];

        yield 'navigation root removal' => ['POST', '/api/admin/navigation/roots/main_header/remove', []];

        yield 'account trash' => ['POST', '/api/admin/users/{target}/trash', []];

        yield 'account restore' => ['POST', '/api/admin/users/{target}/restore', []];
    }

    /** @param array<string,mixed> $body */
    #[DataProvider('sensitiveWrites')]
    public function testRememberedAccessCannotBypassARequiredRouteFlag(string $method, string $path, array $body): void
    {
        $client = $this->client();
        self::staff('fresh-routes@example.org');
        $target = self::staff('fresh-target@example.org');
        $this->post($client, '/api/login', self::credentials('fresh-routes@example.org', override: ['remember' => true]));
        $this->dropSession($client);
        $response = $client->request($method, str_replace('{target}', $target, $path), ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'body' => json_encode((object) $body, JSON_THROW_ON_ERROR)]);
        self::assertSame(403, $response->getStatusCode());
        self::assertSame('password_confirmation_required', $response->toArray(false)['code']);
        self::assertSame('active', self::db()->fetchOne('SELECT status FROM app_user WHERE id = ?', [$target]));
    }

    /** @return iterable<string,array{bool}> */
    public static function guessDirections(): iterable
    {
        yield 'confirmation before sign-in' => [true];

        yield 'sign-in before confirmation' => [false];
    }

    #[DataProvider('guessDirections')]
    public function testConfirmationAndSignInShareThePasswordGuessBudget(bool $confirmationFirst): void
    {
        $client = $this->client();
        self::staff('one-budget@example.org');
        $this->post($client, '/api/login', self::credentials('one-budget@example.org', override: ['remember' => true]));
        $this->dropSession($client);
        $saved = clone $this->rememberedCookie($client);
        $budgets = self::getContainer()->getParameter('app.login.budgets');
        self::assertIsArray($budgets);
        $limit = $budgets['account_client']['limit'];

        if (!$confirmationFirst) {
            // Failed sign-in must not send (and clear) the valid remembered credential used for the later probe.
            $client->getKernelBrowser()->getCookieJar()->clear();
        }

        for ($attempt = 1; $attempt < $limit; ++$attempt) {
            $response = $confirmationFirst
                ? $this->post($client, '/api/login/confirm', ['password' => 'wrong password'])
                : $this->post($client, '/api/login', self::credentials('one-budget@example.org', override: ['password' => 'wrong password']));
            self::assertSame($confirmationFirst ? 422 : 401, $response->getStatusCode());
        }
        $jar = $client->getKernelBrowser()->getCookieJar();
        $jar->clear();
        $jar->set($saved);
        $response = $this->post($client, '/api/login/confirm', ['password' => 'wrong password']);
        self::assertSame(429, $response->getStatusCode());
        self::assertSame('rate_limited', $response->toArray(false)['code']);
        $response = $this->post($client, '/api/login', self::credentials('one-budget@example.org', override: ['password' => 'wrong password']));
        self::assertSame(429, $response->getStatusCode(), 'Sign-in grants no second budget.');
    }

    public function testEndingSessionsOfAPendingAccountPreservesItsOpenInvitation(): void
    {
        $client = $this->client();
        self::staff('pending-admin@example.org');
        [$pending] = self::invite('still-invited@example.org');
        $this->post($client, '/api/login', self::credentials('pending-admin@example.org'));
        $before = self::db()->fetchAssociative('SELECT id, security_version, accepted_at, revoked_at FROM invitation WHERE user_id = ?', [$pending]);
        $response = $this->post($client, '/api/admin/users/' . $pending . '/end-sessions', []);
        self::assertSame(409, $response->getStatusCode());
        self::assertSame('state_conflict', $response->toArray(false)['code']);
        self::assertSame($before, self::db()->fetchAssociative('SELECT id, security_version, accepted_at, revoked_at FROM invitation WHERE user_id = ?', [$pending]));
        self::assertSame(1, (int) self::db()->fetchOne('SELECT security_version FROM app_user WHERE id = ?', [$pending]));
    }

    private static function now(): int
    {
        return self::getContainer()->get(\App\Core\Shared\Application\Clock::class)->now()->getTimestamp();
    }

    private function rememberedCookie(Client $client): \Symfony\Component\BrowserKit\Cookie
    {
        return $client->getKernelBrowser()->getCookieJar()->get('__Host-bx_remember') ?? throw new \LogicException('Missing test cookie.');
    }

    /** Compare only the code: a failed assertion must never dump credential-bearing response headers. */
    private function assertStatus(Client $client, int $expected): void
    {
        self::assertSame($expected, $client->getKernelBrowser()->getResponse()->getStatusCode());
    }

    private function client(): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json', 'User-Agent' => 'Mozilla/5.0 (Macintosh) Chrome/123.4']]);
        $client->getKernelBrowser()->disableReboot();
        self::getContainer()->set(\App\Core\Shared\Application\Clock::class, new \App\Core\Shared\Infrastructure\SystemClock());

        return $client;
    }

    /** @param array<string, mixed> $body */
    private function post(Client $client, string $url, array $body): ResponseInterface
    {
        return $client->request('POST', $url, ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'body' => [] === $body ? '{}' : json_encode($body, \JSON_THROW_ON_ERROR)]);
    }
    private function dropSession(Client $client): void
    {
        $client->getKernelBrowser()->getCookieJar()->expire('__Host-bx_session', '/', 'localhost');
    }
}
