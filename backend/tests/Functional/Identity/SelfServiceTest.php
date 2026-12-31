<?php

declare(strict_types=1);

namespace App\Tests\Functional\Identity;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\PasswordHasher;
use App\Core\Identity\Domain\PlainPassword;
use App\Core\Mail\Application\MailDispatcher;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Infrastructure\Mime\MailMessageBuilder;
use App\Core\Shared\Application\NotificationRequest;
use App\Core\Shared\Application\QueueBacklog;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\InterferingLockStore;
use App\Tests\Support\LeakedPasswordStub;
use App\Tests\Support\MailWorker;
use App\Tests\Support\StaffAccounts;
use Doctrine\ORM\EntityManagerInterface;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Component\Lock\LockFactory;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * Self-service of R-32-33 with the password rules of R-95-31: `PATCH /api/me` changes only name and language,
 * `POST /api/me/change-password` checks the new password (lengths, leaked-password service with retry, fail closed),
 * then the current one, raises the security version, keeps only the caller's rotated session and queues one neutral
 * notice in the account's language.
 */
final class SelfServiceTest extends ApiTestCase
{
    use StaffAccounts;

    private const string ORIGIN = 'http://localhost';

    private const string NEW_PASSWORD = 'a fresh and long passphrase';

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

    public function testNameAndLanguageChangeWithoutTouchingTheSecurityVersion(): void
    {
        [$client, $id] = $this->signedIn('anna@example.org');

        foreach (['application/merge-patch+json', 'application/json'] as $type) {
            $response = $this->patch($client, ['displayName' => '  Anna Maria  ', 'locale' => 'pl'], $type);
            self::assertResponseStatusCodeSame(200, $type);
            self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
            self::assertSame(['id' => $id, 'email' => 'anna@example.org', 'displayName' => 'Anna Maria', 'locale' => 'pl'], array_intersect_key($response->toArray(), array_flip(['id', 'email', 'displayName', 'locale'])));
        }

        $this->patch($client, ['displayName' => null]);
        self::assertSame(['', 'pl'], [$client->request('GET', '/api/me')->toArray()['displayName'], $this->row($id)['locale']]);
        self::assertSame(1, (int) $this->row($id)['security_version']);
    }

    public function testTheProfileFixesTheLanguageAndTheHeaderMenuNeverDoes(): void
    {
        [$client, $id] = $this->signedIn('anna@example.org');
        $chosen = static fn (): bool => (bool) $client->request('GET', '/api/me')->toArray()['localeChosen'];

        // a new account follows the website, and a change of the language alone (the header menu) keeps it so
        self::assertFalse($chosen());
        $this->patch($client, ['locale' => 'fr']);
        self::assertSame([false, 'fr'], [$chosen(), $this->row($id)['locale']]);

        // the profile fixes it; the header menu then changes the fixed language, never the choice
        $response = $this->patch($client, ['locale' => 'de', 'localeChosen' => true]);
        self::assertResponseStatusCodeSame(200);
        self::assertSame(['locale' => 'de', 'localeChosen' => true], array_intersect_key($response->toArray(), array_flip(['locale', 'localeChosen'])));
        $at = $this->row($id)['locale_chosen_at'];
        self::assertNotNull($at);
        $this->patch($client, ['locale' => 'it']);
        self::assertSame([true, 'it', $at], [$chosen(), $this->row($id)['locale'], $this->row($id)['locale_chosen_at']]);

        // the profile hands it back to the website
        $this->patch($client, ['localeChosen' => false]);
        self::assertSame([false, 'it', null], [$chosen(), $this->row($id)['locale'], $this->row($id)['locale_chosen_at']]);
        self::assertSame(1, (int) $this->row($id)['security_version']);
    }

    /** @return iterable<string, array{array<string, mixed>, string, ?string}> */
    public static function refusedUpdates(): iterable
    {
        yield 'profiles' => [['displayName' => 'Mallory', 'profiles' => ['ROLE_ADMIN']], 'invalid_request', null];

        yield 'status' => [['status' => 'active'], 'invalid_request', null];

        yield 'email' => [['email' => 'mallory@example.org'], 'invalid_request', null];

        yield 'id' => [['id' => '0192f0e4-0000-7000-8000-000000000000'], 'invalid_request', null];

        yield 'securityVersion' => [['securityVersion' => 1], 'invalid_request', null];

        yield 'locale outside the seven' => [['displayName' => 'Mallory', 'locale' => 'sv'], 'validation', 'locale'];

        yield 'locale null next to a valid name' => [['displayName' => 'Changed', 'locale' => null], 'validation', 'locale'];

        yield 'locale with a region' => [['locale' => 'de-DE'], 'validation', 'locale'];

        yield 'display name over 100 characters' => [['displayName' => str_repeat('n', 101)], 'validation', 'displayName'];

        yield 'display name with a line break' => [['displayName' => "Anna\nBcc: x@example.org"], 'validation', 'displayName'];

        yield 'display name not a string' => [['displayName' => 42], 'validation', 'displayName'];

        yield 'language choice not a boolean' => [['locale' => 'de', 'localeChosen' => 'yes'], 'validation', 'localeChosen'];

        yield 'language choice null' => [['localeChosen' => null], 'validation', 'localeChosen'];
    }

    /** @param array<string, mixed> $body */
    #[DataProvider('refusedUpdates')]
    public function testAnyOtherMemberOrABadValueIs422AndChangesNothing(array $body, string $code, ?string $field): void
    {
        [$client, $id] = $this->signedIn('anna@example.org');
        $before = $this->row($id);

        $response = $this->patch($client, $body);

        self::assertResponseStatusCodeSame(422);
        $problem = $response->toArray(false);
        self::assertSame($code, $problem['code']);
        self::assertSame(null === $field ? null : [$field], isset($problem['violations']) ? array_column($problem['violations'], 'field') : null);
        self::assertSame($before, $this->row($id), 'Nothing changed.');
    }

    public function testABodyThatIsNotAJsonObjectIs400(): void
    {
        [$client, $id] = $this->signedIn('anna@example.org');
        $before = $this->row($id);

        foreach (['[]', '["displayName"]', '"Anna"', '{"displayName":'] as $body) {
            $response = $client->request('PATCH', '/api/me', ['headers' => ['Origin' => self::ORIGIN, 'Content-Type' => 'application/merge-patch+json'], 'body' => $body]);
            self::assertSame(400, $response->getStatusCode(), $body);
        }
        self::assertSame($before, $this->row($id));
    }

    public function testBothEndpointsNeedASession(): void
    {
        $client = $this->https();
        $this->patch($client, ['displayName' => 'Anna']);
        self::assertResponseStatusCodeSame(401);
        $this->changePassword($client, self::PASSWORD, self::NEW_PASSWORD);
        self::assertResponseStatusCodeSame(401);
    }

    public function testAWrongCurrentPasswordIs422AndChangesNothing(): void
    {
        [$client, $id] = $this->signedIn('anna@example.org');
        $before = $this->row($id);

        $response = $this->changePassword($client, 'not the current password', self::NEW_PASSWORD);

        self::assertResponseStatusCodeSame(422);
        self::assertSame(['code' => 'validation', 'violations' => [['field' => 'currentPassword', 'code' => 'invalid']]], array_intersect_key($response->toArray(false), ['code' => 0, 'violations' => 0]));
        self::assertSame($before, $this->row($id));
        self::assertSame(0, $this->notices());
    }

    public function testTheChangeEndsOtherSessionsAndKeepsTheRotatedCurrentOne(): void
    {
        [$client, $id] = $this->signedIn('anna@example.org');
        $other = $this->https();
        self::signInAs($other, $id);
        self::assertSame(200, $other->request('GET', '/api/me')->getStatusCode());
        $before = $this->sessionId($client);

        $response = $this->changePassword($client, self::PASSWORD, self::NEW_PASSWORD);

        self::assertSame(204, $response->getStatusCode());
        self::assertSame('', $response->getContent());
        self::assertStringNotContainsString('__Host-bx_remember', implode("\n", $response->getHeaders()['set-cookie'] ?? []));
        $after = $this->sessionId($client);
        self::assertNotSame($before, $after, 'The response carries a new session id.');
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_session WHERE sess_id = ?', [$before]), 'The old row is destroyed.');
        self::assertSame(2, (int) $this->row($id)['security_version']);
        self::assertTrue(self::getContainer()->get(PasswordHasher::class)->verify($this->row($id)['password_hash'], PlainPassword::fromString(self::NEW_PASSWORD)));

        self::assertSame(401, $other->request('GET', '/api/me')->getStatusCode(), 'The other session ends at its next request.');
        self::assertSame(200, $client->request('GET', '/api/me')->getStatusCode(), 'The current session stays valid.');
        self::assertSame(200, $client->request('GET', '/api/me')->getStatusCode());
        self::assertSame(1, $this->notices());
    }

    public function testTheNoticeAndThePasswordCommitTogether(): void
    {
        [$client, $id] = $this->signedIn('anna@example.org');
        $before = $this->row($id);
        $client->disableReboot();
        self::getContainer()->set(MailDispatcher::class, new class() implements MailDispatcher {
            public function dispatch(NotificationRequest $request): string
            {
                throw new \RuntimeException('The queue is gone.');
            }

            public function cancelQueued(string $occasion, array $recordIds, string $reason): void
            {
                throw new \LogicException('Cancellation is outside this test.');
            }

            public function isNew(NotificationRequest $request): bool
            {
                return true;
            }
        });

        $response = $this->changePassword($client, self::PASSWORD, self::NEW_PASSWORD);

        self::assertSame(500, $response->getStatusCode());
        self::assertSame($before, $this->row($id), 'Without its notice the change is rolled back.');
    }

    public function testAFullMailQueueKeepsTheChangeAndLeavesOnlyTheNoticeOut(): void
    {
        [$client, $id] = $this->signedIn('anna@example.org');
        // The notice shares the queue budget and the admission lock with every other mail producer (R-95-18).
        self::db()->executeStatement('UPDATE settings SET budget_queue_max = 0');

        $response = $this->changePassword($client, self::PASSWORD, self::NEW_PASSWORD);

        self::assertSame(204, $response->getStatusCode());
        self::assertTrue(self::getContainer()->get(PasswordHasher::class)->verify($this->row($id)['password_hash'], PlainPassword::fromString(self::NEW_PASSWORD)));
        self::assertSame(0, $this->notices(), 'No notice beyond the queue budget.');
        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);
        $warnings = array_filter($handler->getRecords(), static fn (\Monolog\LogRecord $record): bool => 'password_changed_notice' === ($record->context['event'] ?? null));
        self::assertSame([['queue_full', $id]], array_values(array_map(static fn (\Monolog\LogRecord $record): array => [$record->context['result'], $record->context['userId']], $warnings)));
    }

    public function testAMailQueuedByAnotherProducerBeforeTheAdmissionLockIsCounted(): void
    {
        [$client, $id] = $this->signedIn('anna@example.org');
        self::db()->executeStatement('UPDATE settings SET budget_queue_max = 1');
        // A fresh kernel for the next request, so the lock store can be replaced before its first use.
        $client->disableReboot();
        $client->getKernelBrowser()->getKernel()->shutdown();
        $client->getKernelBrowser()->getKernel()->boot();
        // Another producer (a contact request) held the admission lock just before and queued the last free place.
        $store = new InterferingLockStore(QueueBacklog::ADMISSION_LOCK, static function (): void {
            MailWorker::queue(self::getContainer(), 'office@example.com');
            self::getContainer()->get(EntityManagerInterface::class)->flush();
        });
        self::getContainer()->set('app.limiter_lock_factory', new LockFactory($store));

        self::assertSame(204, $this->changePassword($client, self::PASSWORD, self::NEW_PASSWORD)->getStatusCode());

        self::assertSame(1, $store->acquired, 'The change took the admission lock every producer shares.');
        self::assertSame([2, 0, 1], [(int) $this->row($id)['security_version'], $this->notices(), (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent')]);
    }

    /** @return iterable<string, array{string, string}> */
    public static function badLengths(): iterable
    {
        yield '7 characters' => ['short12', 'too_short'];

        yield '129 characters' => [str_repeat('p', 129), 'too_long'];

        yield 'empty' => ['', 'required'];
    }

    #[DataProvider('badLengths')]
    public function testANewPasswordOutsideTheLengthsIs422BeforeAnyCheck(string $password, string $code): void
    {
        [$client, $id] = $this->signedIn('anna@example.org');
        $before = $this->row($id);

        $response = $this->changePassword($client, self::PASSWORD, $password);

        self::assertResponseStatusCodeSame(422);
        self::assertSame([['field' => 'newPassword', 'code' => $code]], $response->toArray(false)['violations']);
        self::assertSame([], LeakedPasswordStub::$requested, 'Nothing is sent to the leaked-password service.');
        self::assertSame($before, $this->row($id));
    }

    public function testALeakedPasswordIsRefusedWithoutSendingItOrItsHash(): void
    {
        [$client, $id] = $this->signedIn('anna@example.org');
        $before = $this->row($id);
        LeakedPasswordStub::$answers[] = LeakedPasswordStub::leaked('password1234');

        $response = $this->changePassword($client, self::PASSWORD, 'password1234');

        self::assertResponseStatusCodeSame(422);
        self::assertSame([['field' => 'newPassword', 'code' => 'compromised']], $response->toArray(false)['violations']);
        $hash = strtoupper(sha1('password1234'));
        self::assertSame(['GET https://api.pwnedpasswords.com/range/' . substr($hash, 0, 5)], LeakedPasswordStub::$requested, 'Only the five-character prefix leaves the server.');
        self::assertSame($before, $this->row($id));
        self::assertSame(0, $this->notices());
    }

    public function testAnOutageOfTheServiceIsARepeatable422(): void
    {
        [$client, $id] = $this->signedIn('anna@example.org');
        $before = $this->row($id);
        LeakedPasswordStub::$answers = [LeakedPasswordStub::timeout(), LeakedPasswordStub::timeout()];

        $response = $this->changePassword($client, self::PASSWORD, self::NEW_PASSWORD);

        self::assertResponseStatusCodeSame(422);
        self::assertSame('password_check_unavailable', $response->toArray(false)['code']);
        self::assertCount(2, LeakedPasswordStub::$requested, 'One retry, then the check fails closed.');
        self::assertSame($before, $this->row($id));
        self::assertSame(0, $this->notices());

        LeakedPasswordStub::$answers = [LeakedPasswordStub::timeout()];
        $this->changePassword($client, self::PASSWORD, self::NEW_PASSWORD);
        self::assertResponseStatusCodeSame(204, 'The retry after one timeout succeeds, and so does the same request later.');
        self::assertCount(4, LeakedPasswordStub::$requested);
    }

    public function testOtherMembersOfTheChangeAreRefused(): void
    {
        [$client, $id] = $this->signedIn('anna@example.org');
        $client->request('POST', '/api/me/change-password', ['headers' => ['Origin' => self::ORIGIN, 'Content-Type' => 'application/json'], 'json' => ['currentPassword' => self::PASSWORD, 'newPassword' => self::NEW_PASSWORD, 'securityVersion' => 1]]);

        self::assertResponseStatusCodeSame(422);
        self::assertSame(1, (int) $this->row($id)['security_version']);
    }

    /** @return iterable<string, array{string}> */
    public static function locales(): iterable
    {
        foreach (['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'] as $locale) {
            yield $locale => [$locale];
        }
    }

    #[DataProvider('locales')]
    public function testOneNeutralNoticeGoesOutInTheAccountsLanguage(string $locale): void
    {
        [$client, $id] = $this->signedIn('anna@example.org');
        $this->patch($client, ['locale' => $locale]);
        self::assertResponseStatusCodeSame(200);
        $password = 'canary-password-' . $locale . '-7f3a';

        $this->changePassword($client, self::PASSWORD, $password);
        self::assertResponseStatusCodeSame(204);

        $em = self::getContainer()->get(EntityManagerInterface::class);
        $intents = $em->getRepository(MailIntent::class)->findBy(['occasion' => 'password-changed']);
        self::assertCount(1, $intents);
        [$intent] = $intents;
        self::assertSame(['staff', 'anna@example.org'], [$intent->role, $intent->address]);
        $payload = $intent->payload();
        self::assertIsArray($payload);
        self::assertIsArray($payload['request']);
        $request = NotificationRequest::fromArray($payload['request']);
        self::assertSame([$locale, ['accountOwnerId' => $id]], [$request->locale, $request->fields]);
        self::assertSame($id, $intent->accountOwnerId);

        $email = self::getContainer()->get(MailMessageBuilder::class)->build($intent)->email;
        $text = (string) $email->getTextBody();
        $html = (string) $email->getHtmlBody();
        self::assertStringContainsString((string) $email->getSubject(), $this->expectedSubjects()[$locale]);
        self::assertStringContainsString('Basic Demo', $text, 'The site name of the snapshot.');

        foreach ([$text, $html, (string) $email->getSubject()] as $part) {
            self::assertStringNotContainsString($id, $part);
            self::assertStringNotContainsString($password, $part);
            self::assertStringNotContainsString(self::PASSWORD, $part);
            self::assertDoesNotMatchRegularExpression('~https?://(?!example\.com/assets/brand/)|token|sig=|nonce~i', str_replace('https://www.w3.org', '', $part), 'No link, no token.');
        }
    }

    public function testTheSecurityLogNamesActorAndTargetButNoPassword(): void
    {
        [$client, $id] = $this->signedIn('anna@example.org');
        $events = [];
        $text = '';
        // The client resets the services after every request, the log handler included: collect after each one.
        $collect = static function () use (&$events, &$text): void {
            $handler = self::getContainer()->get('monolog.handler.main');
            self::assertInstanceOf(TestHandler::class, $handler);

            foreach ($handler->getRecords() as $record) {
                $text .= $record->message . json_encode([$record->context, $record->extra]) . "\n";

                if ('security' === $record->channel && 'password_changed' === ($record->context['event'] ?? null)) {
                    $events[] = [$record->context['result'], $record->context['actorId'], $record->context['userId']];
                }
            }
            $handler->clear();
        };

        $this->changePassword($client, 'canary-wrong-7f3a', self::NEW_PASSWORD);
        $collect();
        $this->changePassword($client, self::PASSWORD, self::NEW_PASSWORD);
        $collect();

        self::assertSame([['failure', $id, $id], ['success', $id, $id]], $events);

        foreach (['canary-wrong-7f3a', self::PASSWORD, self::NEW_PASSWORD, 'anna@example.org'] as $secret) {
            self::assertStringNotContainsString($secret, $text);
        }
    }

    /** @return array<string, string> */
    private function expectedSubjects(): array
    {
        return [
            'en' => 'Your password was changed – Basic Demo',
            'de' => 'Ihr Passwort wurde geändert – Basic Demo',
            'pl' => 'Hasło zostało zmienione – Basic Demo',
            'fr' => 'Votre mot de passe a été modifié – Basic Demo',
            'es' => 'Se ha cambiado su contraseña – Basic Demo',
            'nl' => 'Uw wachtwoord is gewijzigd – Basic Demo',
            'it' => 'La Sua password è stata modificata – Basic Demo',
        ];
    }

    /** @return array{Client, string} */
    private function signedIn(string $email): array
    {
        $client = $this->https();
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $id = self::staff($email);
        self::signInAs($client, $id);

        return [$client, $id];
    }

    private function https(): Client
    {
        return self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
    }

    /** @param array<string, mixed> $body */
    private function patch(Client $client, array $body, string $type = 'application/merge-patch+json'): ResponseInterface
    {
        return $client->request('PATCH', '/api/me', ['headers' => ['Origin' => self::ORIGIN, 'Content-Type' => $type], 'body' => json_encode($body, \JSON_THROW_ON_ERROR)]);
    }

    private function changePassword(Client $client, string $current, string $new): ResponseInterface
    {
        return $client->request('POST', '/api/me/change-password', ['headers' => ['Origin' => self::ORIGIN, 'Content-Type' => 'application/json'], 'json' => ['currentPassword' => $current, 'newPassword' => $new]]);
    }

    /** @return array<string, mixed> */
    private function row(string $id): array
    {
        $row = self::db()->fetchAssociative('SELECT display_name, locale, locale_chosen_at, password_hash, profiles, status, email, security_version FROM app_user WHERE id = ?', [$id]);
        self::assertIsArray($row);

        return $row;
    }

    private function notices(): int
    {
        return (int) self::db()->fetchOne("SELECT COUNT(*) FROM mail_intent WHERE occasion = 'password-changed'");
    }

    private function sessionId(Client $client): string
    {
        $cookie = $client->getCookieJar()->get(LoginTest::COOKIE, '/', 'localhost');
        self::assertNotNull($cookie);

        return $cookie->getValue();
    }
}
