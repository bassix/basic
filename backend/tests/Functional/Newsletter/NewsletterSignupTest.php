<?php

declare(strict_types=1);

namespace App\Tests\Functional\Newsletter;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Mail\Application\MailSuppressions;
use App\Core\Mail\Domain\MailSuppression;
use App\Core\Newsletter\Application\EraseSubscriber;
use App\Core\Newsletter\Application\ImportSubscribers;
use App\Core\Newsletter\Application\NewsletterBudgets;
use App\Core\Newsletter\Application\NewsletterTokens;
use App\Core\Newsletter\Application\SendWaitingConfirmations;
use App\Core\Newsletter\Application\Subscribers;
use App\Core\Newsletter\Application\UnsubscribeSubscriber;
use App\Core\Newsletter\Domain\Subscriber;
use App\Core\Newsletter\Presentation\Api\Resource\NewsletterSubscription;
use App\Tests\Support\MailWorker;
use App\Tests\Support\NewsletterSignups;
use App\Tests\Support\TableSnapshot;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\Routing\RouterInterface;

/**
 * The sign-up and the double opt-in on the real kernel (R-30-11 to R-30-13, R-30-18, AK-30-05): what the tests observe
 * are rows of `newsletter_subscriber`, `newsletter_consent` and `mail_intent`, not only status codes.
 */
#[Group('critical')]
final class NewsletterSignupTest extends ApiTestCase
{
    use NewsletterSignups;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testTheResolvedSignupRouteHasNoFormatAliases(): void
    {
        $client = $this->signupClient();
        $routes = [];

        foreach (self::getContainer()->get(RouterInterface::class)->getRouteCollection() as $route) {
            if (NewsletterSubscription::class === $route->getDefault('_api_resource_class')) {
                $routes[] = [$route->getPath(), $route->getMethods(), $route->compile()->getVariables()];
            }
        }
        self::assertSame([['/api/newsletter/subscribe', ['POST'], []]], $routes, 'Every signup operation must use the static path protected by NewsletterOfferGate.');

        foreach (['/api/newsletter/subscribe', '/api/newsletter/%73ubscribe', '/%61pi/newsletter/subscribe'] as $path) {
            $response = $client->request('POST', $path, ['json' => $this->signupPayload('route-2108@example.invalid', ['hp' => 'route-probe'])]);
            self::assertSame([202, '{"status":"accepted"}'], [$response->getStatusCode(), $response->getContent(false)], $path);
        }

        foreach (['/api/newsletter/subscribe.json', '/api/newsletter/subscribe.jsonld'] as $path) {
            self::assertSame(404, $client->request('POST', $path, ['json' => $this->signupPayload('alias-2108@example.invalid')])->getStatusCode(), $path);
        }
        self::assertSame([[], 0], [$this->subscribers(), $this->mails()], 'Neither honeypot probes nor unmatched format aliases create intake.');
    }

    /** @return iterable<string, array{string}> */
    public static function unavailableOffers(): iterable
    {
        foreach (['no account', 'unverified', 'paused', 'held', 'no public list'] as $condition) {
            yield $condition => [$condition];
        }
    }

    #[DataProvider('unavailableOffers')]
    public function testUnavailableOfferMatchesModuleOffWithoutIntakeOrDisclosure(string $condition): void
    {
        $client = $this->signupClient();
        $this->signup($client, $this->signupPayload('existing-gate-2108@example.invalid', ['lists' => ['019a0000-0000-7000-8000-0000000000ab']]));
        self::assertResponseStatusCodeSame(202);
        $container = self::getContainer();
        $db = self::db();
        $accounts = $container->get(\App\Core\Mail\Application\MailAccounts::class);
        $account = $accounts->current() ?? throw new \LogicException('Seeded account missing.');

        if ('no account' === $condition) {
            $db->executeStatement('DELETE FROM mail_account');
            $container->get(\Doctrine\ORM\EntityManagerInterface::class)->clear();
        } elseif ('unverified' === $condition) {
            $config = ['host' => 'changed.example.test', 'port' => 587, 'encryption' => 'starttls', 'username' => '', 'password' => null];
            $account->update($account->version(), 'Unverified', 'Test', $config, $config, new \DateTimeImmutable(), 'test');
            $accounts->save($account);
        } elseif ('paused' === $condition) {
            $account->updatePolicy($account->version(), 'allowed', 'none', '', true, [], new \DateTimeImmutable(), 'test');
            $accounts->save($account);
        } elseif ('held' === $condition) {
            $container->get(\App\Core\Mail\Application\BulkMailHolds::class)->hold(new \DateTimeImmutable());
        } else {
            // A private list still exists: ready SMTP alone must never expose signup.
            $list = $container->get(\App\Core\Newsletter\Application\NewsletterLists::class)->byKey('signup') ?? throw new \LogicException('Seeded list missing.');
            $list->change('signup', ['en' => 'Private'], false);
            $container->get(\App\Core\Newsletter\Application\NewsletterLists::class)->save($list);
        }
        self::assertFalse($container->get(\App\Core\Shared\Application\NewsletterAvailability::class)->canSend());
        $states = $container->get(\App\Core\Shared\Application\ModuleStates::class);
        $states->save('newsletter', false);
        $off = [];

        foreach ([['POST', '/api/newsletter/subscribe'], ['GET', '/api/newsletter/lists'], ['HEAD', '/api/newsletter/lists']] as [$method, $path]) {
            $response = $client->request($method, $path);
            $off[$method] = [$response->getStatusCode(), $response->getContent(false)];
        }
        self::assertArrayHasKey('POST', $off);
        self::assertArrayHasKey('GET', $off);
        self::assertArrayHasKey('HEAD', $off);
        $offSignup = $off['POST'] ?? throw new \LogicException('Missing module-off signup reference.');
        $states->save('newsletter', true);
        $snapshot = static function () use ($db): array {
            $rows = [];

            foreach (['newsletter_subscriber', 'newsletter_consent', 'newsletter_list_member', 'mail_intent', 'messenger_messages'] as $table) {
                $rows[$table] = TableSnapshot::table($db, $table);
            }

            return $rows;
        };
        $before = $snapshot();
        $logs = $container->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $logs);
        $logs->clear();
        $canary = 'offer-refused-canary-2108@example.invalid';
        $response = $this->signup($client, $this->signupPayload($canary));
        self::assertSame([404, $offSignup[1]], [$response->getStatusCode(), $response->getContent(false)]);
        $channels = $response->getContent(false);

        foreach (['GET', 'HEAD'] as $method) {
            $offList = $off[$method] ?? throw new \LogicException('Missing module-off list reference.');
            $response = $client->request($method, '/api/newsletter/lists');
            self::assertSame([404, $offList[1]], [$response->getStatusCode(), $response->getContent(false)]);
            $channels .= $response->getContent(false);
        }
        // Even malformed input meets the offer refusal before JSON parsing and anti-spam checks.
        $response = $client->request('POST', '/api/newsletter/subscribe', ['headers' => ['Content-Type' => 'text/plain'], 'body' => '{']);
        self::assertSame($offSignup, [$response->getStatusCode(), $response->getContent(false)]);

        foreach (['/api/newsletter/%73ubscribe', '/%61pi/newsletter/subscribe', '/api/newsletter/subscribe.json', '/api/newsletter/subscribe.jsonld'] as $path) {
            $response = $client->request('POST', $path, ['json' => $this->signupPayload($canary)]);
            self::assertSame($offSignup, [$response->getStatusCode(), $response->getContent(false)], $path);
            $channels .= $response->getContent(false);
        }
        self::assertSame($before, $snapshot(), 'Refusal changes no subscriber, consent, membership, mail or delivery.');
        $channels .= json_encode(array_map(static fn (\Monolog\LogRecord $record): array => $record->toArray(), $logs->getRecords()), \JSON_THROW_ON_ERROR);
        self::assertStringNotContainsString($canary, $channels);
    }

    /** @return iterable<string, array{string}> */
    public static function privacyStates(): iterable
    {
        foreach (['module off', 'held', 'no public list'] as $state) {
            yield $state => [$state];
        }
    }

    #[DataProvider('privacyStates')]
    public function testExistingTokensKeepTheirPrivacyEffectsWithoutAnOffer(string $state): void
    {
        $client = $this->signupClient();
        $clock = $this->controlledClock();
        $this->signup($client, $this->signupPayload('privacy-2108@example.invalid', now: $clock->now()->getTimestamp()));
        self::assertResponseStatusCodeSame(202);
        $confirm = $this->confirmationToken('privacy-2108@example.invalid');
        $id = (string) self::db()->fetchOne('SELECT id FROM newsletter_subscriber');
        $tokens = self::getContainer()->get(NewsletterTokens::class);
        $preferences = $tokens->preferencesToken($id);
        $unsubscribe = $tokens->unsubscribeToken($id);

        if ('module off' === $state) {
            self::getContainer()->get(\App\Core\Shared\Application\ModuleStates::class)->save('newsletter', false);
        } elseif ('held' === $state) {
            self::getContainer()->get(\App\Core\Mail\Application\BulkMailHolds::class)->hold($clock->now());
        } else {
            $lists = self::getContainer()->get(\App\Core\Newsletter\Application\NewsletterLists::class);
            $list = $lists->byKey('signup') ?? throw new \LogicException('Seeded list missing.');
            $list->change('signup', ['en' => 'Private'], false);
            $lists->save($list);
        }
        self::assertSame(404, $client->request('GET', '/api/newsletter/lists')->getStatusCode());
        self::assertSame(204, $client->request('POST', '/api/newsletter/confirm', ['json' => ['token' => $confirm]])->getStatusCode());
        self::assertSame('confirmed', self::db()->fetchOne('SELECT status FROM newsletter_subscriber'));
        self::assertSame(200, $client->request('POST', '/api/newsletter/preferences/read', ['json' => ['token' => $preferences]])->getStatusCode());
        self::assertSame(204, $client->request('POST', '/api/newsletter/preferences', ['json' => ['token' => $preferences, 'locale' => 'de', 'lists' => []]])->getStatusCode());
        self::assertSame('de', self::db()->fetchOne('SELECT locale FROM newsletter_subscriber'));
        self::assertSame(410, $client->request('POST', '/api/newsletter/confirm', ['json' => ['token' => $confirm]])->getStatusCode(), 'Confirmation remains single-use.');
        self::assertSame(404, $client->request('POST', '/api/newsletter/preferences/read', ['json' => ['token' => 'unknown']])->getStatusCode());
        $clock->advance(91 * 86400);
        self::assertSame(410, $client->request('POST', '/api/newsletter/preferences/read', ['json' => ['token' => $preferences]])->getStatusCode());
        self::assertSame(204, $client->request('POST', '/api/newsletter/unsubscribe', ['json' => ['token' => $unsubscribe]])->getStatusCode());
        self::assertSame('unsubscribed', self::db()->fetchOne('SELECT status FROM newsletter_subscriber'));
        self::assertSame(['confirmed', 'requested', 'withdrawn'], self::db()->fetchFirstColumn('SELECT event FROM newsletter_consent ORDER BY event'));
    }

    public function testAnErasedSuppressionStillPreventsFreshPublicSignup(): void
    {
        $client = $this->signupClient();
        $c = self::getContainer();
        $c->get(MailSuppressions::class)->add(new MailSuppression('01900000-0000-7000-8000-0000000000ab', 'erased@example.org', 'bounce', '5.1.1', new \DateTimeImmutable()));
        $c->get(\App\Core\Shared\Application\Transaction::class)->runWriting(static fn () => $c->get(\App\Core\Mail\Application\ForgetMailRecords::class)->forgetAddressesWithoutReason(['erased@example.org']));
        $response = $this->signup($client, $this->signupPayload('ERASED@example.org'));
        self::assertSame([202, '{"status":"accepted"}'], [$response->getStatusCode(), $response->getContent(false)]);
        self::assertSame([[], 0], [$this->subscribers(), $this->mails()]);
        self::assertSame(0, $c->get(NewsletterBudgets::class)->signupProtection()['mails']['used']);
    }

    public function testAnObjectCannotSelectLists(): void
    {
        $client = $this->signupClient();
        $response = $this->signup($client, $this->signupPayload('reader@example.org', ['lists' => new \stdClass()]));
        self::assertResponseStatusCodeSame(422);
        self::assertSame('invalid_request', $response->toArray(false)['code']);
        self::assertSame([[], 0], [$this->subscribers(), $this->mails()]);
    }

    public function testTheStepsRunInTheOrderHoneypotTokenMinimumTimeLimitsValidation(): void
    {
        $client = $this->signupClient();
        $now = self::now();
        $broken = ['email' => 'not an address', 'consent' => false, 'name' => ['invalid-type']];

        // 1. A filled honeypot wins over a forged token and invalid fields: the quiet 202, nothing else.
        $this->signup($client, $this->signupPayload('x', ['hp' => 'canary-honeypot', 'sig' => str_repeat('0', 64)] + $broken));
        self::assertResponseStatusCodeSame(202);
        // 2. The token comes before the minimum time, the limits and the validation.
        $response = $this->signup($client, $this->signupPayload('x', ['sig' => str_repeat('0', 64)] + $broken));
        self::assertResponseStatusCodeSame(422);
        self::assertSame('token_invalid', $response->toArray(false)['code'] ?? null);
        // 3. A form younger than 3 seconds is dropped before the validation.
        $this->signup($client, $broken + self::forge($now - 1, $now - 1, 'newsletter') + $this->signupPayload('x'));
        self::assertResponseStatusCodeSame(202);

        // 4. The limits come before the validation: five invalid sign-ups of one client are refused as such, the sixth is silently dropped.
        for ($i = 0; $i < 5; ++$i) {
            $this->signup($client, $this->signupPayload('x', ['email' => 'invalid ' . $i] + $broken));
            self::assertResponseStatusCodeSame(422);
        }
        $this->signup($client, $this->signupPayload('x', ['email' => 'invalid 6'] + $broken));
        self::assertResponseStatusCodeSame(202);
        self::assertSame([[], 0], [$this->subscribers(), $this->mails()], 'Nothing of all this was stored or mailed.');

        // 5. A fresh client reaches the validation: every violation is named, the value never.
        $response = $this->signup($client, $this->signupPayload('x', $broken + ['consentText' => '']), '198.51.100.20');
        self::assertResponseStatusCodeSame(422);
        $violations = $response->toArray(false)['violations'] ?? [];
        self::assertSame([['field' => 'email', 'code' => 'invalid'], ['field' => 'consent', 'code' => 'required'], ['field' => 'consentText', 'code' => 'required'], ['field' => 'name', 'code' => 'invalid']], $violations);
    }

    /** @return iterable<string, array{array<string, mixed>, ?string}> */
    public static function optionalNames(): iterable
    {
        yield 'old request omits name' => [[], null];

        yield 'explicit null' => [['name' => null], null];

        yield 'empty string' => [['name' => ''], null];

        yield 'Unicode spaces' => [['name' => " \u{00a0}\u{2003} "], null];

        yield '120 code points' => [['name' => str_repeat('é', 120)], str_repeat('é', 120)];
    }

    /** @param array<string, mixed> $fields */
    #[DataProvider('optionalNames')]
    public function testOptionalNamesKeepTheExistingSignupContract(array $fields, ?string $stored): void
    {
        $client = $this->signupClient();
        $response = $this->signup($client, $this->signupPayload('optional@example.invalid', $fields));
        self::assertSame([202, '{"status":"accepted"}'], [$response->getStatusCode(), $response->getContent(false)]);
        self::assertSame($stored, $this->subscribers()[0]['name']);
        self::assertSame(['pending', 1], [$this->subscribers()[0]['status'], $this->mails()]);
    }

    /** @return iterable<string, array{mixed}> */
    public static function invalidNames(): iterable
    {
        foreach ([str_repeat('é', 121), "Name Privacy Canary f8c2\n", "Name Privacy Canary f8c2\r", "Name Privacy Canary f8c2\t", "Name Privacy Canary f8c2\0", [], ['Name Privacy Canary f8c2'], ['value' => 'Name Privacy Canary f8c2'], 42, 1.5, true, false] as $i => $name) {
            yield 'invalid input ' . $i => [$name];
        }
    }

    #[DataProvider('invalidNames')]
    public function testInvalidNamesHaveAFixedErrorWithoutStorageMailOrLogDisclosure(mixed $name): void
    {
        $client = $this->signupClient();
        $logs = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $logs);
        $logs->clear();
        $response = $this->signup($client, $this->signupPayload('invalid@example.invalid', ['name' => $name]));
        self::assertResponseStatusCodeSame(422);
        self::assertSame('validation', $response->toArray(false)['code']);
        self::assertSame([['field' => 'name', 'code' => 'invalid']], $response->toArray(false)['violations']);
        self::assertSame([[], 0, 0], [$this->subscribers(), $this->mails(), (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_consent')]);
        self::assertNotEmpty($logs->getRecords());
        $channels = $response->getContent(false) . json_encode(array_map(static fn (\Monolog\LogRecord $record): array => $record->toArray(), $logs->getRecords()), \JSON_THROW_ON_ERROR|\JSON_UNESCAPED_UNICODE);
        self::assertFalse(str_contains($channels, 'Name Privacy Canary f8c2'), 'Rejected subscriber data must stay private.');
        self::assertFalse(str_contains($channels, str_repeat('é', 121)), 'Rejected subscriber data must stay private.');
    }

    public function testTheAnswerIsTheSameForEverySubscriberState(): void
    {
        $client = $this->signupClient();
        $subscribers = self::getContainer()->get(Subscribers::class);
        $now = new \DateTimeImmutable('2031-03-03 09:00:00');

        foreach (['confirmed', 'blocked', 'pending', 'unsubscribed', 'bounced'] as $i => $status) {
            $subscriber = new Subscriber('01900000-0000-7000-8000-00000000000' . ($i + 1), $status . '@example.org', 'en', 'v', $now);
            $subscriber->changeName('Stored Name Canary e4b1');
            $subscriber->requestConsent(str_repeat('a', 64), 'en', 'v', $now);
            $subscriber->confirm($now);

            if ('blocked' === $status) {
                $subscriber->block();
            } elseif ('pending' === $status) {
                $subscriber->requestConsent(str_repeat('b', 64), 'en', 'v', $now);
            } elseif ('unsubscribed' === $status) {
                $subscriber->unsubscribe($now);
            } elseif ('bounced' === $status) {
                $subscriber->bounce();
            }
            $subscribers->save($subscriber);
        }
        self::getContainer()->get(MailSuppressions::class)->add(new MailSuppression('01900000-0000-7000-8000-0000000000aa', 'suppressed@example.org', 'bounce', '5.1.1', $now));
        $answers = [];

        foreach (['new@example.org', 'confirmed@example.org', 'blocked@example.org', 'bounced@example.org', 'pending@example.org', 'unsubscribed@example.org', 'suppressed@example.org', 'NEW@example.org'] as $i => $address) {
            $response = $this->signup($client, $this->signupPayload($address, name: 'Replacement Canary b7d2'), '198.51.100.' . (30 + $i));
            $headers = $response->getHeaders(false);
            unset($headers['date']);
            $answers[$address] = [$response->getStatusCode(), $response->getContent(false), $headers];
        }

        self::assertSame(202, $answers['new@example.org'][0]);
        self::assertSame('{"status":"accepted"}', $answers['new@example.org'][1]);
        self::assertStringContainsString('no-store', $answers['new@example.org'][2]['cache-control'][0]);

        foreach ($answers as $address => $answer) {
            self::assertSame($answers['new@example.org'], $answer, $address);
        }
        // Pending and returning addresses may receive a fresh link; stopped and suppressed ones receive nothing (R-33-31).
        self::assertSame(['blocked@example.org' => 'blocked', 'bounced@example.org' => 'bounced', 'confirmed@example.org' => 'confirmed', 'new@example.org' => 'pending', 'pending@example.org' => 'pending', 'unsubscribed@example.org' => 'pending'], array_column($this->subscribers(), 'status', 'email'));
        self::assertSame(3, $this->mails());
        self::assertSame(0, (int) self::db()->fetchOne("SELECT COUNT(*) FROM mail_intent WHERE address IN ('blocked@example.org', 'bounced@example.org', 'confirmed@example.org', 'suppressed@example.org')"));
        self::assertSame(['Stored Name Canary e4b1'], self::db()->fetchFirstColumn("SELECT DISTINCT name FROM newsletter_subscriber WHERE email <> 'new@example.org'"));

        foreach ([[], ['name' => null]] as $fields) {
            $response = $this->signup($client, $this->signupPayload('pending@example.org', $fields), '198.51.100.90');
            self::assertSame([202, '{"status":"accepted"}'], [$response->getStatusCode(), $response->getContent(false)]);
            self::assertSame('Stored Name Canary e4b1', self::db()->fetchOne("SELECT name FROM newsletter_subscriber WHERE email = 'pending@example.org'"));
        }
    }

    public function testPendingBecomesConfirmedThroughPostOnlyWithTheConsentEvidence(): void
    {
        $client = $this->signupClient();

        $logs = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $logs);
        $logs->clear();
        $name = 'Élodie Name Privacy Canary f8c2';
        $response = $this->signup($client, $this->signupPayload('Reader@Example.org', ['locale' => 'de'], name: " \u{2003}E\u{0301}lodie Name Privacy Canary f8c2\u{00a0} "));
        self::assertSame('{"status":"accepted"}', $response->getContent(false));
        $token = $this->confirmationToken('reader@example.org');
        $row = $this->subscribers()[0];
        self::assertSame(['reader@example.org', 'pending', 'de', hash('sha256', self::TEXT)], [$row['email'], $row['status'], $row['locale'], $row['text_version']]);
        self::assertSame($name, $row['name']);
        $payload = self::db()->fetchOne("SELECT payload FROM mail_intent WHERE occasion = 'newsletter_confirm'");
        self::assertIsString($payload);
        self::assertSame(['link'], array_keys(json_decode($payload, true, flags: \JSON_THROW_ON_ERROR)['request']['fields']));
        self::assertFalse(str_contains($payload, 'Name Privacy Canary f8c2'), 'Confirmation payload must stay free of subscriber names.');
        self::assertNotSame($token, $row['confirm_hash'], 'Only a hash of the token is stored.');

        // A scanner or prefetcher that opens the link in the mail only GETs the page; the API offers no GET that confirms.
        foreach (['GET', 'PUT', 'PATCH'] as $method) {
            $response = $client->request($method, '/api/newsletter/confirm?token=' . $token);
            self::assertContains($response->getStatusCode(), [404, 405]);
        }
        self::assertSame('pending', $this->subscribers()[0]['status']);

        $client->request('POST', '/api/newsletter/confirm', ['headers' => ['Content-Type' => 'application/json'], 'json' => ['token' => $token]]);
        self::assertResponseStatusCodeSame(204);
        $row = $this->subscribers()[0];
        self::assertSame(['confirmed', null], [$row['status'], $row['confirm_hash']]);
        self::assertSame($name, $row['name']);
        $consent = self::db()->fetchAllAssociative('SELECT event, purpose, text_version, locale, source FROM newsletter_consent ORDER BY occurred_at, event DESC');
        self::assertSame([['requested', 'newsletter', hash('sha256', self::TEXT), 'de', 'form'], ['confirmed', 'newsletter', hash('sha256', self::TEXT), 'de', 'form']], array_map(array_values(...), $consent));
        self::assertSame(['event', 'purpose', 'text_version', 'locale', 'source'], array_keys($consent[0]), 'No IP, user agent or hash of them is part of the evidence.');
        $evidence = self::db()->fetchAllAssociative('SELECT * FROM newsletter_consent');
        self::assertNotEmpty($logs->getRecords());
        $channels = json_encode([$evidence, array_map(static fn (\Monolog\LogRecord $record): array => $record->toArray(), $logs->getRecords())], \JSON_THROW_ON_ERROR);
        self::assertFalse(str_contains($channels, 'Name Privacy Canary f8c2'), 'Accepted subscriber data must stay private.');
    }

    public function testConsentVersionsPreserveEarlierEvidenceAfterNewCopyAndConfirmation(): void
    {
        $client = $this->signupClient();
        $clock = $this->controlledClock();
        $oldText = 'Synthetic consent: store my address. Privacy policy';
        $newText = 'Synthetic consent: store my address and optional name. Privacy policy';
        $address = 'history@example.invalid';
        $this->signup($client, $this->signupPayload($address, ['consentText' => $oldText], $clock->now()->getTimestamp()));
        $client->request('POST', '/api/newsletter/confirm', ['json' => ['token' => $this->confirmationToken($address)]]);
        self::assertResponseStatusCodeSame(204);
        $id = $this->subscribers()[0]['id'];
        self::assertIsString($id);
        $oldRecords = self::db()->fetchAllAssociative('SELECT * FROM newsletter_consent WHERE subscriber_id = ? ORDER BY id', [$id]);
        self::assertCount(2, $oldRecords);
        self::assertSame([hash('sha256', $oldText), hash('sha256', $oldText)], array_column($oldRecords, 'text_version'));
        $client->request('POST', '/api/newsletter/unsubscribe', ['json' => ['token' => self::getContainer()->get(NewsletterTokens::class)->unsubscribeToken($id)]]);
        self::assertResponseStatusCodeSame(204);
        $clock->advance(86401);

        $this->signup($client, $this->signupPayload($address, ['consentText' => $newText], $clock->now()->getTimestamp()));
        self::assertResponseStatusCodeSame(202);
        $client->request('POST', '/api/newsletter/confirm', ['json' => ['token' => $this->confirmationToken($address)]]);
        self::assertResponseStatusCodeSame(204);
        self::assertSame(hash('sha256', $newText), $this->subscribers()[0]['text_version']);
        self::assertSame($oldRecords, self::db()->fetchAllAssociative('SELECT * FROM newsletter_consent WHERE id IN (?, ?) ORDER BY id', array_column($oldRecords, 'id')));
        self::assertSame([
            ['confirmed', hash('sha256', $newText)], ['requested', hash('sha256', $newText)],
        ], self::db()->fetchAllNumeric('SELECT event, text_version FROM newsletter_consent WHERE subscriber_id = ? AND text_version = ? ORDER BY event', [$id, hash('sha256', $newText)]));
    }

    public function testPublicActionsAndInvalidPreferenceLinksNeverDiscloseAStoredName(): void
    {
        $client = $this->signupClient();
        $name = 'Public Name Canary a1705';
        $response = $this->signup($client, $this->signupPayload('private@example.invalid', name: $name));
        self::assertSame(202, $response->getStatusCode());
        $channels = $response->getContent(false);
        $id = $this->subscribers()[0]['id'];
        self::assertIsString($id);
        self::assertSame($name, $this->subscribers()[0]['name']);
        $tokens = self::getContainer()->get(NewsletterTokens::class);
        $response = $this->signup($client, $this->signupPayload('private@example.invalid'));
        self::assertSame(202, $response->getStatusCode());
        $channels .= $response->getContent(false);

        // Reading preferences with the owner's valid token intentionally returns their editable name.
        // Public actions, invalid reads and tokens of another purpose must never disclose it.
        foreach ([
            ['/confirm', ['token' => $this->confirmationToken('private@example.invalid')], 204],
            ['/confirm', ['token' => 'invalid'], 410],
            ['/preferences/read', ['token' => 'invalid'], 404],
            ['/preferences/read', ['token' => $tokens->unsubscribeToken($id)], 404],
            ['/preferences', ['token' => 'invalid', 'locale' => 'en', 'lists' => []], 204],
            ['/preferences', ['token' => $tokens->preferencesToken($id), 'locale' => 'en', 'lists' => []], 204],
            ['/unsubscribe', ['token' => 'invalid'], 204],
            ['/unsubscribe', ['token' => $tokens->unsubscribeToken($id)], 204],
        ] as [$path, $payload, $status]) {
            $response = $client->request('POST', '/api/newsletter' . $path, ['json' => $payload]);
            self::assertSame($status, $response->getStatusCode(), $path);
            $channels .= $response->getContent(false) . json_encode($response->getHeaders(false), \JSON_THROW_ON_ERROR);
        }
        self::assertStringNotContainsString($name, $channels);
        self::assertSame($name, $this->subscribers()[0]['name']);
        self::assertSame('unsubscribed', $this->subscribers()[0]['status']);
    }

    public function testAnExpiredAReusedAndAForgedTokenAreRefusedAndChangeNothing(): void
    {
        $client = $this->signupClient();
        $clock = $this->controlledClock();
        $this->signup($client, $this->signupPayload('late@example.org', now: $clock->now()->getTimestamp()));
        $this->signup($client, $this->signupPayload('once@example.org', now: $clock->now()->getTimestamp()), '198.51.100.11');
        $late = $this->confirmationToken('late@example.org');
        $once = $this->confirmationToken('once@example.org');
        $gone = static fn (): array => ['{"type":"about:blank","title":"Gone","status":410,"detail":"This link is invalid or has expired.","code":"link_invalid"}'];
        $confirm = function (string $token) use ($client): array {
            $response = $client->request('POST', '/api/newsletter/confirm', ['headers' => ['Content-Type' => 'application/json'], 'json' => ['token' => $token]]);

            return [$response->getStatusCode(), $response->getContent(false)];
        };

        self::assertSame(204, $confirm($once)[0]);
        // Reuse, a forged token of the right shape, a swapped one and input that is no token answer identically.
        self::assertSame([410, $gone()[0]], $confirm($once));
        self::assertSame([410, $gone()[0]], $confirm(str_repeat('A', 22)));
        self::assertSame([410, $gone()[0]], $confirm('short'));
        // Seven days later the other link is dead.
        $clock->advance(604800 + 1);
        self::assertSame([410, $gone()[0]], $confirm($late));
        self::assertSame(['late@example.org' => 'pending', 'once@example.org' => 'confirmed'], array_column($this->subscribers(), 'status', 'email'));
    }

    /** #1322: at the default 25/h a large import takes the bulk share only; sign-ups keep their own share and are never dropped. */
    public function testSignUpsDuringALargeImportGetTheirMailWithinTheHourAndNeverVanish(): void
    {
        $client = $this->signupClient();
        $clock = $this->controlledClock();
        MailWorker::settings(self::getContainer(), 25);
        $csv = "email\n" . implode("\n", array_map(static fn (int $i): string => "bulk{$i}@example.org", range(1, 140))) . "\n";
        $report = self::getContainer()->get(ImportSubscribers::class)($csv, false, '', 'admin-1');
        self::assertSame([10, 130, 13], [$report['mailed'], $report['waiting'], $report['waitingHours']], 'The import takes the bulk share of the 15 an hour.');
        $imported = $this->mails();

        for ($i = 1; $i <= 7; ++$i) {
            $this->signup($client, $this->signupPayload("visitor{$i}@example.org", now: $clock->now()->getTimestamp()), '198.51.100.' . (100 + $i));
            self::assertResponseStatusCodeSame(202);
        }
        $visitors = static fn (): int => (int) self::db()->fetchOne("SELECT COUNT(*) FROM newsletter_subscriber WHERE email LIKE 'visitor%'");
        self::assertSame([5, 7], [$this->mails() - $imported, $visitors()], 'Five sign-ups are mailed at once, the other two are kept and wait.');

        $clock->advance(3601);
        self::assertSame(2, (int) self::getContainer()->get(SendWaitingConfirmations::class)() - 10, 'The next hour mails the waiting sign-ups first, then the next import share.');
        self::assertSame(0, (int) self::db()->fetchOne("SELECT COUNT(*) FROM newsletter_subscriber WHERE email LIKE 'visitor%' AND confirm_mailed_at IS NULL"));
    }

    /** B2: a flood of sign-ups from many clients is charged to the global budget and the waiting rows are capped, whatever the share. */
    public function testAFloodFromManyClientsNeitherGrowsTheTableNorExceedsTheHourlyBudget(): void
    {
        $client = $this->signupClient();
        $clock = $this->controlledClock();
        MailWorker::settings(self::getContainer(), 25);
        $stored = static fn (): int => (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_subscriber');

        for ($hour = 1; $hour <= 4; ++$hour) {
            $before = $stored();

            for ($i = 1; $i <= 130; ++$i) {
                $this->signup($client, $this->signupPayload("flood{$hour}-{$i}@example.org", now: $clock->now()->getTimestamp()), \sprintf('10.%d.%d.%d', $hour, intdiv($i, 250), $i % 250));
                self::assertResponseStatusCodeSame(202);
            }
            self::assertLessThanOrEqual(100, $stored() - $before, 'At most 100 sign-ups an hour are taken, mailed or waiting.');
            $numbers = self::getContainer()->get(NewsletterBudgets::class)->signupProtection();
            self::assertSame(4 === $hour ? 110 : 30, $numbers['refused'], 'Both the global cap and the full waiting queue count refusals.');
            $clock->advance(3601);
        }
        self::assertSame(300, (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_subscriber WHERE confirm_mailed_at IS NULL'), 'The waiting rows stop at the cap of 300.');
        self::assertLessThanOrEqual(20, $this->mails(), 'Only the sign-up share of each hour is mailed.');
    }

    public function testFiftyRepeatedSubmissionsSendOneMailAndANewLinkOnlyAfterTheCooldown(): void
    {
        $client = $this->signupClient();
        $clock = $this->controlledClock();

        for ($i = 0; $i < 50; ++$i) {
            $this->signup($client, $this->signupPayload('bomb@example.org', now: $clock->now()->getTimestamp()), '198.51.100.' . (100 + $i % 20));
            self::assertResponseStatusCodeSame(202);
        }
        self::assertSame(1, $this->mails());

        $clock->advance(86400 + 1);
        $this->signup($client, $this->signupPayload('bomb@example.org', now: $clock->now()->getTimestamp()), '198.51.100.200');
        self::assertSame([2, 1], [$this->mails(), \count($this->subscribers())]);
    }

    public function testAStrangerResubmittingAnUnsubscribedAddressNeverLetsTheRetentionDeleteTheConsentEvidence(): void
    {
        $client = $this->signupClient();
        $clock = $this->controlledClock();
        $at = static fn (): int => $clock->now()->getTimestamp();
        $this->signup($client, $this->signupPayload('ada@example.org', now: $at()));
        $client->request('POST', '/api/newsletter/confirm', ['headers' => ['Content-Type' => 'application/json'], 'json' => ['token' => $this->confirmationToken('ada@example.org')]]);
        $id = (string) self::db()->fetchOne('SELECT id FROM newsletter_subscriber');
        self::getContainer()->get(UnsubscribeSubscriber::class)(self::getContainer()->get(NewsletterTokens::class)->unsubscribeToken($id));
        self::assertSame('unsubscribed', $this->subscribers()[0]['status']);

        // Anyone may submit the address again once the 24 hour cooldown is over: it is pending again, the evidence stays.
        $clock->advance(86400 + 1);
        $this->signup($client, $this->signupPayload('ada@example.org', now: $at()), '198.51.100.77');
        self::assertSame('pending', $this->subscribers()[0]['status']);
        $clock->advance(15 * 86400);

        self::assertSame(0, self::getContainer()->get(EraseSubscriber::class)->trashPending());
        self::assertSame(['ada@example.org'], array_column($this->subscribers(), 'email'));
        self::assertSame(['requested', 'confirmed', 'withdrawn', 'requested'], self::db()->fetchFirstColumn("SELECT event FROM newsletter_consent WHERE subscriber_id = ? ORDER BY occurred_at, CASE event WHEN 'requested' THEN 1 WHEN 'confirmed' THEN 2 ELSE 3 END", [$id]));
    }
}
