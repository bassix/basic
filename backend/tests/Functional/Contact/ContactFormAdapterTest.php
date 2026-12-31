<?php

declare(strict_types=1);

namespace App\Tests\Functional\Contact;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Contact\Application\SubmitContactRequest;
use App\Core\Contact\Domain\ContactRequest;
use App\Core\Mail\Application\SendMailIntent;
use App\Core\Shared\Application\AntiSpam\AntiSpamInterface;
use App\Core\Shared\Application\AntiSpam\Verdict;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Transaction;
use App\Core\Site\Domain\Settings;
use App\Core\Site\Infrastructure\Persistence\OperatorSeeder;
use App\Tests\Support\AwayDatabase;
use App\Tests\Support\ContactAcknowledgementKernel;
use App\Tests\Support\ContactRequests;
use App\Tests\Support\ProjectRequestFields;
use App\Tests\Support\SettingsEdit;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Driver\AbstractException;
use Doctrine\DBAL\Exception\ConnectionLost;
use Doctrine\DBAL\Exception\DeadlockException;
use Doctrine\DBAL\Exception\DriverException;
use Doctrine\DBAL\Exception\LockWaitTimeoutException;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Events;
use Doctrine\Persistence\Event\LifecycleEventArgs;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\KernelBrowser;
use Symfony\Component\BrowserKit\Cookie;
use Symfony\Component\DomCrawler\Crawler;
use Symfony\Component\DomCrawler\Form;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Lock\Key;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\PersistingStoreInterface;
use Symfony\Component\Messenger\Event\SendMessageToTransportsEvent;
use Symfony\Component\Messenger\Exception\TransportException;

/**
 * The no-JS adapter `POST /contact` on the real kernel (R-31-11, R-95-38, R-95-62): the same rows, limiter state and
 * answers as the JSON channel, plus the CSRF matrix, the re-rendered form and the headers of every page.
 */
#[Group('critical')]
final class ContactFormAdapterTest extends ApiTestCase
{
    use ContactRequests;

    private const array LOCALES = ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'];

    private const array TITLES = ['en' => 'Contact', 'de' => 'Kontakt', 'pl' => 'Kontakt', 'fr' => 'Contact', 'es' => 'Contacto', 'nl' => 'Contact', 'it' => 'Contatti'];

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private static bool $requireAcknowledgement = false;

    #[\Override]
    protected function tearDown(): void
    {
        self::$requireAcknowledgement = false;
        parent::tearDown();
    }

    public function testAValidFormPostAnswers303ToTheThanksPageOfItsLocaleAndBotsGetTheSameAnswer(): void
    {
        $browser = $this->browser();

        $response = $this->form($browser, $this->fields($this->token(), ['locale' => 'de', 'subject' => ' Frage ', 'extra' => ['company' => 'Acme']]));

        self::assertSame(303, $response->getStatusCode());
        self::assertSame('/de/kontakt/danke', $response->headers->get('Location'));
        $this->assertSecured($response, false);
        $rows = $this->rows();
        self::assertCount(1, $rows);
        self::assertSame([self::CLIENT_NAME, self::CLIENT_EMAIL, 'Frage', 'de', 'new'], [$rows[0]['name'], $rows[0]['email'], $rows[0]['subject'], $rows[0]['locale'], $rows[0]['status']]);

        // An unsupported locale lands on the default; a filled honeypot or a form younger than 3 s answers the identical 303 and stores nothing (R-95-10).
        $now = self::now();
        $cases = [
            'accepted' => $this->fields($this->token(), ['locale' => 'xx', 'email' => 'second@example.org', 'message' => 'A second message with an unsupported locale.']),
            'honeypot' => $this->fields($this->token(), ['hp' => 'canary-honeypot-1b2c', 'email' => 'bot@example.org']),
            'too_fast' => $this->fields(self::forge($now - 1, $now - 1), ['email' => 'fast@example.org']),
        ];
        $answers = [];

        foreach ($cases as $case => $fields) {
            $response = $this->form($browser, $fields);
            $headers = $response->headers->all();
            unset($headers['date']);
            $answers[$case] = ['status' => $response->getStatusCode(), 'location' => $response->headers->get('Location'), 'body' => $response->getContent(), 'headers' => $headers];
        }
        self::assertSame([303, '/en/contact/thanks'], [$answers['accepted']['status'], $answers['accepted']['location']]);

        foreach ($answers as $case => $answer) {
            self::assertSame($answers['accepted'], $answer, $case);
        }
        self::assertSame(2, $this->rowsIn('contact_request'));
        self::assertSame(0, $this->rowsIn('messenger_messages'));
    }

    public function testDefaultNoticeSendsWithoutACheckboxAndValidationRendersTheAccessibleNotice(): void
    {
        $browser = $this->browser();
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $response = $this->form($browser, $this->fields($this->token(), ['consent' => null]));
        self::assertSame(303, $response->getStatusCode());
        self::assertSame(1, $this->rowsIn('contact_request'));
        self::assertSame(1, $this->rowsIn('mail_intent'));
        $response = $this->form($browser, $this->fields($this->token(), ['email' => 'notice-render@example.org', 'name' => 'X', 'consent' => null]));
        self::assertSame(422, $response->getStatusCode());
        $crawler = new Crawler((string) $response->getContent());
        self::assertCount(0, $crawler->filter('input[name="consent"]'));
        self::assertCount(0, $crawler->filter('#consent-error'));
        self::assertSame('contact-privacy-notice', $crawler->filter('form')->attr('aria-describedby'));
        self::assertCount(1, $crawler->filter('form[novalidate]'));
        self::assertStringContainsString('Your details are used to answer your request. Details:', $crawler->filter('#contact-privacy-notice')->text());
        self::assertSame('/en/privacy', $crawler->filter('#contact-privacy-notice a')->attr('href'));
        self::assertCount(1, $crawler->filter('#contact-privacy-notice + button[type="submit"]'));
        self::assertSame(1, $this->rowsIn('contact_request'));
        self::assertSame(1, $this->rowsIn('mail_intent'));
    }

    public function testEnabledAcknowledgementRendersARequiredCheckboxAndNativeValuesFollowTheSamePolicy(): void
    {
        self::$requireAcknowledgement = true;
        $browser = $this->browser();
        self::getContainer()->get(OperatorSeeder::class)->seed();

        foreach ([null, 'false'] as $value) {
            $response = $this->form($browser, $this->fields($this->token(), ['consent' => $value]));
            self::assertSame(422, $response->getStatusCode());
            $crawler = new Crawler((string) $response->getContent());
            self::assertCount(1, $crawler->filter('input[name="consent"][required][aria-invalid="true"]'));
            self::assertCount(0, $crawler->filter('form[novalidate]'));
            self::assertSame('Please acknowledge the privacy notice before sending.', $crawler->filter('#consent-error')->text());
            self::assertSame(0, $this->rowsIn('contact_request'));
            self::assertSame(0, $this->rowsIn('mail_intent'));
            self::assertSame(0, $this->rowsIn('messenger_messages'));
        }

        foreach (['on', 'true', '1'] as $i => $value) {
            $response = $this->form($browser, $this->fields($this->token(), ['email' => 'native' . $i . '@example.org', 'message' => 'Native checkbox acknowledgement number ' . $i, 'consent' => $value]));
            self::assertSame(303, $response->getStatusCode());
            self::assertSame($i + 1, $this->rowsIn('contact_request'));
            self::assertSame($i + 1, $this->rowsIn('mail_intent'));
        }
    }

    public function testTheCsrfMatrixOfTheStatelessToken(): void
    {
        $browser = $this->browser();
        $fields = $this->fields($this->token());
        $refused = [
            'missing field'      => [array_diff_key($fields, ['_token' => 1]), ['HTTP_ORIGIN' => 'http://localhost']],
            'wrong value'        => [['_token' => 'not-the-cookie-name'] + $fields, ['HTTP_ORIGIN' => 'http://localhost']],
            'long wrong value'   => [['_token' => str_repeat('x', 24)] + $fields, ['HTTP_ORIGIN' => 'http://localhost']],
            'long, fetch site'   => [['_token' => str_repeat('x', 40)] + $fields, ['HTTP_SEC_FETCH_SITE' => 'same-origin']],
            'foreign origin'     => [$fields, ['HTTP_ORIGIN' => 'https://evil.example']],
            'sibling subdomain'  => [$fields, ['HTTP_ORIGIN' => 'http://evil.localhost']],
            'foreign referer'    => [$fields, ['HTTP_REFERER' => 'https://evil.example/en/contact']],
            'no origin, referer' => [$fields, []],
        ];

        foreach ($refused as $case => [$body, $server]) {
            $response = $this->form($browser, $body, $server + ['HTTP_ORIGIN' => null, 'HTTP_REFERER' => null]);
            self::assertSame(403, $response->getStatusCode(), $case);
            $this->assertSecured($response);
            self::assertStringContainsString('The form could not be accepted', (string) $response->getContent(), $case);
            self::assertStringNotContainsString(self::CLIENT_EMAIL, (string) $response->getContent(), $case);
        }
        // A bare POST without body or Content-Type (the curl of the issue) is a missing token, not a media type.
        $browser->restart();
        $browser->request('POST', '/contact', [], [], ['HTTP_ORIGIN' => 'http://localhost']);
        self::assertSame(403, $browser->getResponse()->getStatusCode(), 'bare POST');
        $this->assertSecured($browser->getResponse());
        self::assertSame(0, $this->rowsIn('contact_request'), 'A refused CSRF check stores nothing.');
        self::assertSame(0, $this->rowsIn('messenger_messages'), 'A refused CSRF check queues no mail.');
        self::assertSame(0, $this->rowsIn('rate_limit_states'), 'A refused CSRF check reaches no limiter.');

        // Same-origin by Origin, by Referer alone and by Sec-Fetch-Site pass.
        $accepted = [['HTTP_ORIGIN' => 'http://localhost'], ['HTTP_REFERER' => 'http://localhost/en/contact'], ['HTTP_SEC_FETCH_SITE' => 'same-origin']];

        foreach ($accepted as $i => $server) {
            $response = $this->form($browser, $this->fields($this->token(), ['message' => 'Same-origin message number ' . $i . ' of the CSRF matrix.']), $server + ['HTTP_ORIGIN' => null]);
            self::assertSame(303, $response->getStatusCode(), (string) $i);
        }
        self::assertSame(3, $this->rowsIn('contact_request'));
    }

    public function testTheJsonChannelAndTheFormShareTheCountersAndTheLimitPageNamesTheWait(): void
    {
        $startedAt = microtime(true);
        $browser = $this->browser();
        $client = $this->client();

        for ($i = 1; $i <= 5; ++$i) {
            $this->post($client, $this->payload($this->token(), ['email' => 'visitor' . $i . '@example.org', 'message' => 'Message number ' . $i . ' through the JSON channel.']));
            self::assertResponseStatusCodeSame(202, (string) $i);
        }

        $response = $this->form($browser, $this->fields($this->token(), ['locale' => 'de', 'email' => 'visitor6@example.org']));

        self::assertSame(429, $response->getStatusCode());
        $retryAfter = (int) $response->headers->get('Retry-After');
        self::assertGreaterThan(0, $retryAfter);
        // Symfony rounds the retry timestamp up; the request budget remains five per hour.
        self::assertGreaterThanOrEqual(3600 - (int) ceil(microtime(true) - $startedAt), $retryAfter);
        self::assertLessThanOrEqual(3601, $retryAfter);
        $this->assertSecured($response);
        $html = (string) $response->getContent();
        self::assertStringContainsString('<html lang="de">', $html);
        self::assertStringContainsString('Zu viele Anfragen', $html);
        self::assertStringContainsString('etwa ' . (int) ceil($retryAfter / 60) . ' Minuten', $html);
        // The input stays with the visitor (#3012), in a page that nobody keeps.
        $crawler = new Crawler($html);
        self::assertSame('visitor6@example.org', $crawler->filter('input[name="email"]')->attr('value'));
        self::assertCount(0, $crawler->filter('[aria-invalid]'));
        self::assertSame(5, $this->rowsIn('contact_request'));
    }

    public function testMailsBeyondTheQueueBudgetAnswerTheLimitPageAndStoreNothing(): void
    {
        $browser = $this->browser();
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $settings = self::getContainer()->get(\App\Core\Site\Application\SiteRepository::class)->settings();
        self::assertInstanceOf(Settings::class, $settings);
        // One recipient plus the confirmation are two mails; the queue holds one.
        SettingsEdit::apply($settings, contactConfirmation: true, budgetQueueMax: 1);
        self::getContainer()->get(\App\Core\Site\Application\SiteRepository::class)->saveSettings($settings);

        $response = $this->form($browser, $this->fields($this->token(), ['locale' => 'de']));

        self::assertSame(429, $response->getStatusCode());
        self::assertStringContainsString('Zu viele Anfragen', (string) $response->getContent());
        self::assertSame([0, 0], [$this->rowsIn('contact_request'), $this->rowsIn('mail_intent')]);

        // The same page is sent again once there is room: one request, with its two mails (#3012).
        $page = new Crawler((string) $response->getContent());
        $this->connection()->update('settings', ['budget_queue_max' => 100], ['id' => 1]);
        $again = $this->form($this->browser(), $this->filled($page));
        self::assertSame([303, 1, 2], [$again->getStatusCode(), $this->rowsIn('contact_request'), $this->rowsIn('mail_intent')]);
    }

    /** #3012: the store of the limits is away for a moment. What the visitor typed is text, whatever it looks like. */
    public function testATemporaryFailureKeepsTheInputEscapedAndTheRetryStoresOneRequest(): void
    {
        $browser = $this->browser();
        $browser->disableReboot();
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $canary = 'A message with <script>alert("canary-503")</script> & more';
        $away = self::createStub(AntiSpamInterface::class);
        $away->method('check')->willReturn(Verdict::invalid(Rejection::StoreUnavailable->value));
        self::getContainer()->set(AntiSpamInterface::class, $away);
        $response = $this->form($browser, $this->fields($this->token(), ['locale' => 'de', 'message' => $canary, 'subject' => 'Frage', 'extra' => ['company' => 'Acme "Ltd"']]));

        self::assertSame([503, '5'], [$response->getStatusCode(), $response->headers->get('Retry-After')]);
        $this->assertSecured($response);
        $html = (string) $response->getContent();
        self::assertStringNotContainsString('<script>', $html);
        $crawler = new Crawler($html);
        self::assertSame([$canary, 'Frage', 'Acme "Ltd"', ''], [$crawler->filter('textarea[name="message"]')->text(null, false), $crawler->filter('input[name="subject"]')->attr('value'), $crawler->filter('input[name="extra[company]"]')->attr('value'), $crawler->filter('input[name="hp"]')->attr('value')]);
        self::assertStringContainsString('Die Nachricht konnte nicht gesendet werden', $crawler->filter('[role="alert"]')->text());
        self::assertSame(0, $this->rowsIn('contact_request'));

        // The next request meets the real checks again.
        $again = $this->form($this->browser(), $this->filled($crawler));
        self::assertSame([303, 1, 1], [$again->getStatusCode(), $this->rowsIn('contact_request'), $this->rowsIn('mail_intent')]);
        self::assertSame($canary, $this->rows()[0]['message']);
    }

    /** @return iterable<string, array{class-string<DriverException>}> */
    public static function failures(): iterable
    {
        yield 'a deadlock' => [DeadlockException::class];

        yield 'a lock that is not free in time' => [LockWaitTimeoutException::class];

        yield 'a lost connection' => [ConnectionLost::class];
    }

    /**
     * #3012: the database fails while the request is written. Nothing of it stays, the visitor gets the form back, and the same
     * form sent again is one request with one notification, through both channels.
     *
     * @param class-string<DriverException> $failure
     */
    #[DataProvider('failures')]
    public function testAWriteThatFailsForAMomentKeepsTheInputAndTheRetryStoresOneRequest(string $failure): void
    {
        $client = $this->client();
        $browser = $client->getKernelBrowser();
        $browser->disableReboot();
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $calls = 0;
        $this->whenARequestIsWritten(static function () use ($failure, &$calls): never {
            ++$calls;

            throw new $failure(new class('The row is written, the commit never comes.') extends AbstractException {}, null);
        });
        $response = $this->form($browser, $this->fields($this->token(), ['locale' => 'de', 'message' => 'Bitte rufen Sie mich zurück.']));

        self::assertSame([503, '5', 1], [$response->getStatusCode(), $response->headers->get('Retry-After'), $calls]);
        $this->assertSecured($response);
        $crawler = new Crawler((string) $response->getContent());
        self::assertSame('Bitte rufen Sie mich zurück.', $crawler->filter('textarea[name="message"]')->text(null, false));
        self::assertStringContainsString('Die Nachricht konnte nicht gesendet werden', $crawler->filter('[role="alert"]')->text());

        $again = $this->form($this->browser(), $this->filled($crawler));
        self::assertSame([303, 1, 1], [$again->getStatusCode(), $this->rowsIn('contact_request'), $this->rowsIn('mail_intent')]);
        self::assertSame('Bitte rufen Sie mich zurück.', $this->rows()[0]['message']);
    }

    /** #3012: the database is away from the first query to the end of the answer. The form still comes back, from the files of the project. */
    public function testADatabaseThatIsAwayAllTheTimeStillGivesTheFormBack(): void
    {
        $browser = $this->browser();
        $browser->disableReboot();
        self::getContainer()->get(OperatorSeeder::class)->seed();
        self::getContainer()->get(EntityManagerInterface::class)->clear();
        AwayDatabase::from(self::getContainer()->get(Connection::class));
        $response = $this->form($browser, $this->fields($this->token(), ['locale' => 'de', 'message' => 'Bitte <b>rufen</b> Sie mich zurück.', 'extra' => ['company' => 'Acme']]));

        self::assertSame([503, '5'], [$response->getStatusCode(), $response->headers->get('Retry-After')]);
        $this->assertSecured($response);
        $crawler = new Crawler((string) $response->getContent());
        self::assertSame(['Bitte <b>rufen</b> Sie mich zurück.', self::CLIENT_EMAIL, 'Acme'], [$crawler->filter('textarea[name="message"]')->text(null, false), $crawler->filter('input[name="email"]')->attr('value'), $crawler->filter('input[name="extra[company]"]')->attr('value')]);
        self::assertStringContainsString('Die Nachricht konnte nicht gesendet werden', $crawler->filter('[role="alert"]')->text());

        // The checks before a submission hold here as well: nobody gets their own text back in our page through a foreign one.
        self::assertSame(403, $this->form($browser, $this->fields($this->token()), ['HTTP_ORIGIN' => 'https://evil.example'])->getStatusCode());
        self::assertSame(415, $this->form($browser, $this->fields($this->token()), ['CONTENT_TYPE' => 'text/plain'])->getStatusCode());

        $again = $this->form($this->browser(), $this->filled($crawler));
        self::assertSame([303, 1, 1], [$again->getStatusCode(), $this->rowsIn('contact_request'), $this->rowsIn('mail_intent')]);
    }

    /** #3012: from the commit on the answer is success. A lock that cannot be given back ends by its time limit. */
    public function testALockThatIsNotGivenBackAfterTheCommitIsStillASuccess(): void
    {
        $browser = $this->browser();
        $browser->disableReboot();
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $store = new class() implements PersistingStoreInterface {
            public int $releases = 0;

            public function save(Key $key): void
            {
            }

            public function delete(Key $key): void
            {
                // The limits use the same factory; only the lock of the submission cannot be given back.
                if (SubmitContactRequest::LOCK !== (string) $key) {
                    return;
                }
                ++$this->releases;

                throw new ConnectionLost(new class('The server has gone away.') extends AbstractException {}, null);
            }

            public function exists(Key $key): bool
            {
                return SubmitContactRequest::LOCK === (string) $key;
            }

            public function putOffExpiration(Key $key, float $ttl): void
            {
            }
        };
        self::getContainer()->set('app.limiter_lock_factory', new LockFactory($store));
        $response = $this->form($browser, $this->fields($this->token()));

        self::assertSame([303, 1, 1], [$response->getStatusCode(), $this->rowsIn('contact_request'), $this->rowsIn('mail_intent')]);
        self::assertGreaterThan(0, $store->releases);
    }

    /** #3012: the same for work that only waited for the commit, and for a database that is gone right after it: nothing behind the commit needs it. */
    public function testWhatFailsAfterTheCommitIsStillASuccess(): void
    {
        $browser = $this->browser();
        $browser->disableReboot();
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $transaction = self::getContainer()->get(Transaction::class);
        $connection = self::getContainer()->get(Connection::class);
        $this->whenARequestIsWritten(static function () use ($transaction, $connection): void {
            $transaction->afterCommit(static function () use ($connection): never {
                AwayDatabase::from($connection);

                throw new ConnectionLost(new class('The server has gone away.') extends AbstractException {}, null);
            });
        });
        $response = $this->form($browser, $this->fields($this->token()));

        self::assertSame(303, $response->getStatusCode());
        self::assertStringEndsWith('/en/contact/thanks', (string) $response->headers->get('Location'));
        $this->browser();
        self::assertSame([1, 1], [$this->rowsIn('contact_request'), $this->rowsIn('mail_intent')]);
    }

    /** #3012: the database goes for good between the first question and the write: neither the rollback nor the page can ask it again. */
    public function testADatabaseThatGoesDuringTheSubmissionStillGivesTheFormBack(): void
    {
        $browser = $this->browser();
        $browser->disableReboot();
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $connection = self::getContainer()->get(Connection::class);
        $this->whenARequestIsWritten(static fn () => AwayDatabase::from($connection), Events::prePersist);
        $response = $this->form($browser, $this->fields($this->token(), ['locale' => 'de', 'message' => 'Bitte rufen Sie mich zurück.']));

        self::assertSame([503, '5'], [$response->getStatusCode(), $response->headers->get('Retry-After')]);
        self::assertSame('Bitte rufen Sie mich zurück.', new Crawler((string) $response->getContent())->filter('textarea[name="message"]')->text(null, false));
        $this->browser();
        self::assertSame(0, $this->rowsIn('contact_request'));
    }

    /**
     * #3012, #3082: the request is written, then its mail goes into the queue. A deadlock there leaves on MariaDB only the failed
     * rollback to a savepoint, behind the wrappers of Messenger, and nothing in the chain says deadlock.
     */
    public function testADeadlockWhileTheMailIsQueuedGivesTheFormBackAndTheRetryStoresOneRequest(): void
    {
        $browser = $this->browser();
        $browser->disableReboot();
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $written = null;
        self::getContainer()->get('event_dispatcher')->addListener(SendMessageToTransportsEvent::class, function (SendMessageToTransportsEvent $event) use (&$written): void {
            if (!$event->getEnvelope()->getMessage() instanceof SendMailIntent) {
                return;
            }
            $written = $this->rowsIn('contact_request');

            throw new TransportException('The message was not stored.', 0, new DriverException(new class('SQLSTATE[42000]: Syntax error or access violation: 1305 SAVEPOINT DOCTRINE_2 does not exist', '42000', 1305) extends AbstractException {}, null));
        });
        $response = $this->form($browser, $this->fields($this->token(), ['message' => 'Please <b>call</b> me back.']));

        self::assertSame(1, $written, 'The row is there when the queue fails.');
        self::assertSame([503, '5'], [$response->getStatusCode(), $response->headers->get('Retry-After')]);
        $this->assertSecured($response);
        self::assertStringNotContainsString('<b>call</b>', (string) $response->getContent());
        $crawler = new Crawler((string) $response->getContent());
        self::assertSame('Please <b>call</b> me back.', $crawler->filter('textarea[name="message"]')->text(null, false));
        self::assertSame([0, 0], [$this->rowsIn('contact_request'), $this->rowsIn('mail_intent')]);

        $again = $this->form($this->browser(), $this->filled($crawler));
        self::assertSame([303, 1, 1], [$again->getStatusCode(), $this->rowsIn('contact_request'), $this->rowsIn('mail_intent')]);
    }

    public function testTheJsonChannelSaysWhenToTryAgainAfterAWriteThatFails(): void
    {
        $client = $this->client();
        $client->disableReboot();
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $this->whenARequestIsWritten(static fn (): never => throw new DeadlockException(new class('deadlock') extends AbstractException {}, null));
        $response = $this->post($client, $this->payload($this->token()));

        self::assertSame([503, '5', 'store_unavailable'], [$response->getStatusCode(), $response->getHeaders(false)['retry-after'][0] ?? null, $response->toArray(false)['code'] ?? null]);
    }

    public function testValidationErrorsReRenderTheFormWithTheInputKeptEscapedAndAFreshTokenOfTheSameTs0(): void
    {
        self::$requireAcknowledgement = true;
        $browser = $this->browser();
        $token = $this->token();
        $canary = '<script>alert("canary-xss-7a1f")</script>';

        $response = $this->form($browser, $this->fields($token, ['name' => 'X', 'email' => 'not-an-address', 'subject' => str_repeat('s', 151), 'message' => $canary, 'consent' => null, 'extra' => ['company' => 'Acme <b>Ltd</b>']]));

        self::assertSame(422, $response->getStatusCode());
        $this->assertSecured($response);
        $html = (string) $response->getContent();
        $crawler = new Crawler($html);
        self::assertStringNotContainsString('<script>', $html, 'The canary is text, never markup (R-95-53).');
        $message = $crawler->filter('textarea#message[name="message"]');
        self::assertCount(1, $message);
        self::assertSame('6', $message->attr('rows'));
        self::assertSame($canary, $message->text(null, false));
        self::assertStringContainsString('&lt;script&gt;alert(&quot;canary-xss-7a1f&quot;)&lt;/script&gt;', $html);
        self::assertSame(['X', 'not-an-address', str_repeat('s', 151), 'Acme <b>Ltd</b>', ''], [
            $crawler->filter('input[name="name"]')->attr('value'), $crawler->filter('input[name="email"]')->attr('value'), $crawler->filter('input[name="subject"]')->attr('value'),
            $crawler->filter('input[name="extra[company]"]')->attr('value'), $crawler->filter('input[name="hp"]')->attr('value'),
        ]);
        self::assertSame('Please check the marked fields and send your message again.', trim($crawler->filter('.notice')->text()));
        self::assertSame(
            ['name' => 'Please enter at least 2 characters.', 'email' => 'Please enter a valid e-mail address.', 'subject' => 'Please use at most 150 characters.', 'consent' => 'Please acknowledge the privacy notice before sending.'],
            array_combine(['name', 'email', 'subject', 'consent'], $crawler->filter('.error')->each(static fn (Crawler $error): string => $error->text())),
        );
        self::assertCount(4, $crawler->filter('[aria-invalid="true"]'));
        self::assertSame(['name-error', 'email-error', 'subject-error', 'consent-error'], $crawler->filter('[aria-invalid="true"]')->each(static fn (Crawler $field): string => (string) $field->attr('aria-describedby')));

        // A too short message is reported too; the field keeps its text.
        $response = $this->form($browser, $this->fields($token, ['message' => 'too short']));
        self::assertSame(422, $response->getStatusCode());
        self::assertSame(['Please enter at least 10 characters.'], new Crawler((string) $response->getContent())->filter('.error')->each(static fn (Crawler $error): string => $error->text()));
        self::assertSame(['csrf-token', 'en', (string) $token['ts0'], (string) self::now()], [$this->hidden($crawler, '_token'), $this->hidden($crawler, 'locale'), $this->hidden($crawler, 'ts0'), $this->hidden($crawler, 'ts')]);
        self::assertNotSame($token['nonce'], $this->hidden($crawler, 'nonce'));
        self::assertSame(self::sign($token['ts0'], self::now(), $this->hidden($crawler, 'nonce')), $this->hidden($crawler, 'sig'), 'The fresh token is signed by the server.');
        self::assertSame(0, $this->rowsIn('contact_request'));
    }

    public function testTypedExtraFieldsReRenderAsTheirControlsAndAnInvalidChoiceIsNeverEchoed(): void
    {
        ProjectRequestFields::$enabled = true;
        $browser = $this->browser();
        $canary = '"><script>alert(1)</script>canary-choice';

        try {
            $response = $this->form($browser, $this->fields($this->token(), ['locale' => 'de', 'email' => 'not-an-address', 'extra' => ['product' => $canary, 'type' => 'quote', 'phone' => '+49 221 4710456', 'details' => 'Line <b>one</b>']]));
        } finally {
            ProjectRequestFields::$enabled = false;
        }

        self::assertSame(422, $response->getStatusCode());
        $html = (string) $response->getContent();
        $crawler = new Crawler($html);
        self::assertStringNotContainsString('canary-choice', $html, 'An invalid choice value is dropped, not reflected.');
        self::assertSame(['Firma', 'Telefon', 'Second e-mail', 'Produktgruppe', 'Projektdetails'], $crawler->filter('label[for^="extra-"]')->each(static fn (Crawler $label): string => $label->text()));
        self::assertSame(['', 'facades', 'roofs'], $crawler->filter('select[name="extra[product]"] option')->each(static fn (Crawler $option): string => (string) $option->attr('value')));
        self::assertCount(0, $crawler->filter('select[name="extra[product]"] option[selected]'));
        self::assertSame('Request type', $crawler->filter('fieldset legend')->text());
        self::assertSame(['quote'], $crawler->filter('input[type="radio"][name="extra[type]"][checked]')->each(static fn (Crawler $radio): string => (string) $radio->attr('value')));
        self::assertSame('tel', $crawler->filter('input[name="extra[phone]"]')->attr('type'));
        self::assertSame('email', $crawler->filter('input[name="extra[contactMail]"]')->attr('type'));
        self::assertSame('Line <b>one</b>', $crawler->filter('textarea[name="extra[details]"]')->text());
        self::assertStringContainsString('Line &lt;b&gt;one&lt;/b&gt;</textarea>', $html);
    }

    public function testAnExpiredOrForgedTokenAnswers422WithAFreshTokenAndTheResendIsStoredOnce(): void
    {
        self::$requireAcknowledgement = true;
        $browser = $this->browser();
        $now = self::now();
        $expired = self::forge($now - 7260, $now - 7260);

        $response = $this->form($browser, $this->fields($expired));

        self::assertSame(422, $response->getStatusCode());
        $crawler = new Crawler((string) $response->getContent());
        self::assertStringContainsString('The form has expired.', $crawler->filter('.notice')->text());
        self::assertSame((string) $expired['ts0'], $this->hidden($crawler, 'ts0'), 'ts0 is kept for a valid old signature (R-95-11).');
        self::assertSame(self::CLIENT_NAME, $crawler->filter('input[name="name"]')->attr('value'));
        self::assertCount(1, $crawler->filter('input[name="consent"][checked]'), 'The consent stays ticked.');
        self::assertSame(0, $this->rowsIn('contact_request'));

        $fresh = ['ts0' => $this->hidden($crawler, 'ts0'), 'ts' => $this->hidden($crawler, 'ts'), 'nonce' => $this->hidden($crawler, 'nonce'), 'sig' => $this->hidden($crawler, 'sig')];
        $response = $this->form($browser, $this->fields($fresh));
        self::assertSame(303, $response->getStatusCode());
        self::assertSame(1, $this->rowsIn('contact_request'));

        // A forged signature is refused the same way; the new token starts a new ts0.
        $response = $this->form($browser, $this->fields(['ts0' => $now - 60, 'ts' => $now - 60, 'nonce' => str_repeat('a', 32), 'sig' => str_repeat('0', 64)], ['email' => 'forged@example.org']));
        self::assertSame(422, $response->getStatusCode());
        self::assertSame((string) $now, $this->hidden(new Crawler((string) $response->getContent()), 'ts0'));
        self::assertSame(1, $this->rowsIn('contact_request'));
    }

    public function testEveryPageRendersInSevenLocalesWithTheCspNonceOfItsStyle(): void
    {
        $browser = $this->browser();
        $browser->disableReboot();
        $pages = [];

        // Every refused submission consumes the client and e-mail limits (R-95-12), so each locale is another visitor.
        foreach (self::LOCALES as $i => $locale) {
            $visitor = ['locale' => $locale, 'email' => $locale . '@example.org'];
            $address = ['REMOTE_ADDR' => '203.0.113.' . ($i + 1)];
            $form = $this->form($browser, $this->fields($this->token(), $visitor + ['name' => '', 'message' => '', 'consent' => null]), $address);
            $crawler = new Crawler((string) $form->getContent());
            self::assertCount(0, $crawler->filter('input[name="consent"]'));
            self::assertNotSame('', trim($crawler->filter('#contact-privacy-notice')->text()));
            $privacySlugs = ['en' => 'privacy', 'de' => 'datenschutz', 'pl' => 'polityka-prywatnosci', 'fr' => 'confidentialite', 'es' => 'privacidad', 'nl' => 'privacyverklaring', 'it' => 'informativa-privacy'];
            self::assertSame('/' . $locale . '/' . $privacySlugs[$locale], $crawler->filter('#contact-privacy-notice a')->attr('href'));
            self::assertStringContainsString('<h1>' . self::TITLES[$locale] . '</h1>', (string) $form->getContent());
            $pages[$locale . ' 422'] = $form;
            $pages[$locale . ' 403'] = $this->form($browser, $this->fields($this->token(), $visitor), $address + ['HTTP_ORIGIN' => 'https://evil.example']);
            $pages[$locale . ' 415'] = $this->form($browser, $this->fields($this->token(), $visitor), $address + ['CONTENT_TYPE' => 'application/json']);
        }
        // The budgets are checked before the fields (R-31-02), so the limit pages come last, with an exhausted intake budget.
        $em = self::getContainer()->get(EntityManagerInterface::class);
        // A zero budget cannot be set through the model any more; the row is exhausted directly for the limit pages.
        $em->getConnection()->update('settings', ['budget_intake_per_hour' => 0], ['id' => 1]);
        $em->clear();

        foreach (self::LOCALES as $i => $locale) {
            $pages[$locale . ' 429'] = $this->form($browser, $this->fields($this->token(), ['locale' => $locale, 'email' => $locale . '@example.org']), ['REMOTE_ADDR' => '203.0.113.' . ($i + 1)]);
        }

        foreach ($pages as $case => $response) {
            [$locale, $status] = explode(' ', $case);
            self::assertSame((int) $status, $response->getStatusCode(), $case);
            $this->assertSecured($response);
            $html = (string) $response->getContent();
            self::assertStringContainsString('<html lang="' . $locale . '">', $html, $case);
            self::assertSame(1, preg_match('/<h1>([^<]+)<\/h1>/', $html, $heading), $case);
            self::assertNotSame('', trim($heading[1] ?? ''), $case);
        }
        self::assertSame(0, $this->rowsIn('contact_request'));
    }

    public function testEveryLanguageReachesTheAddressOfTheWebsiteInOneStep(): void
    {
        $slugs = (string) file_get_contents(\dirname(__DIR__, 4) . '/frontend/libs/core/i18n/src/legal-slugs.ts');
        $browser = $this->browser();

        foreach (['contact' => '/contact', '\'contact/thanks\'' => '/contact/thanks'] as $page => $path) {
            self::assertSame(1, preg_match('~\n  ' . $page . ': \{([^}]+)\}~', $slugs, $table), $page);

            foreach (self::LOCALES as $locale) {
                self::assertSame(1, preg_match('~\b' . $locale . ': \'([^\']+)\'~', $table[1] ?? '', $slug), $locale);
                $browser->request('GET', $path, [], [], ['HTTP_ACCEPT_LANGUAGE' => $locale]);
                self::assertSame('/' . $locale . '/' . ($slug[1] ?? ''), $browser->getResponse()->headers->get('Location'));
            }
        }
    }

    public function testGetNeverRendersAFormAndRedirectsToTheSsrPages(): void
    {
        $browser = $this->browser();

        $cases = [
            ['/contact', ['HTTP_ACCEPT_LANGUAGE' => 'pl-PL,pl;q=0.9,en;q=0.5'], '/pl/kontakt'],
            ['/contact?utm=a&x=b%20c', ['HTTP_ACCEPT_LANGUAGE' => 'de'], '/de/kontakt?utm=a&x=b%20c'],
            ['/contact', ['HTTP_ACCEPT_LANGUAGE' => 'ja'], '/en/contact'],
            ['/contact', ['HTTP_ACCEPT_LANGUAGE' => ''], '/en/contact'],
            ['/contact/thanks', ['HTTP_ACCEPT_LANGUAGE' => 'de'], '/de/kontakt/danke'],
        ];

        foreach ($cases as [$path, $server, $target]) {
            $browser->request('GET', $path, [], [], $server);
            $response = $browser->getResponse();
            self::assertSame(303, $response->getStatusCode(), $path);
            self::assertSame($target, $response->headers->get('Location'), $path);
            self::assertSame('', $response->getContent());
            $this->assertSecured($response, false);
        }
        $browser->request('PUT', '/contact');
        self::assertSame(405, $browser->getResponse()->getStatusCode());
        $this->assertSecured($browser->getResponse(), false);
        $browser->request('PUT', '/contact', [], [], ['HTTPS' => 'on']);
        self::assertSame(405, $browser->getResponse()->getStatusCode());
        $this->assertSecured($browser->getResponse(), false);
        self::assertFalse($browser->getResponse()->headers->has('Strict-Transport-Security'), 'HSTS only in prod (R-94-02).');

        // A site whose default is not its first locale: no or an unknown Accept-Language leads to the default (R-31-03).
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $settings = $em->find(Settings::class, 1);
        self::assertInstanceOf(Settings::class, $settings);
        SettingsEdit::apply($settings, locales: ['en', 'de'], defaultLocale: 'de');
        $em->flush();
        $browser->disableReboot();

        // BrowserKit sends `en-us` unless told otherwise; an empty header stands for none. The remembered choice wins, a language the
        // site does not offer is no choice.
        $cases = [
            ['/contact', '', null, '/de/kontakt'],
            ['/contact', 'ja', null, '/de/kontakt'],
            ['/contact', 'en-GB', null, '/en/contact'],
            ['/contact/thanks', 'ja', null, '/de/kontakt/danke'],
            ['/contact', 'de', 'en', '/en/contact'],
            ['/contact', 'en', 'pl', '/en/contact'],
        ];

        foreach ($cases as [$path, $accepted, $remembered, $target]) {
            if (null !== $remembered) {
                $browser->getCookieJar()->set(new Cookie('bx_lang', $remembered));
            }
            $browser->request('GET', $path, [], [], ['HTTP_ACCEPT_LANGUAGE' => $accepted]);
            self::assertSame($target, $browser->getResponse()->headers->get('Location'));
        }
        self::assertSame(0, $this->rowsIn('contact_request'));
        self::assertSame(0, $this->rowsIn('rate_limit_states'));
    }

    /**
     * Only the starter's own test extension is registered, never one of a build-out (#1129).
     *
     * @param array<mixed> $options
     */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ContactAcknowledgementKernel(self::$requireAcknowledgement);
    }

    private function browser(): KernelBrowser
    {
        return $this->client()->getKernelBrowser();
    }

    /**
     * @param array<string, mixed> $token
     * @param array<string, mixed> $overrides a null value removes the field
     *
     * @return array<string, mixed>
     */
    private function fields(array $token, array $overrides = []): array
    {
        $fields = $overrides + array_map(strval(...), $token) + ['_token' => 'csrf-token', 'locale' => 'en', 'name' => self::CLIENT_NAME, 'email' => self::CLIENT_EMAIL, 'subject' => 'Question', 'message' => self::CLIENT_MESSAGE, 'consent' => 'on', 'hp' => ''];

        return array_filter($fields, static fn (mixed $value): bool => null !== $value);
    }

    /**
     * @param array<string, mixed>       $fields
     * @param array<string, string|null> $server
     */
    private function form(KernelBrowser $browser, array $fields, array $server = []): Response
    {
        // Without a history BrowserKit adds no Referer of its own, so every row of the CSRF matrix sends exactly the headers it names.
        $browser->restart();
        $browser->request('POST', '/contact', $fields, [], array_filter($server + ['HTTP_ORIGIN' => 'http://localhost', 'CONTENT_TYPE' => 'application/x-www-form-urlencoded'], static fn (?string $value): bool => null !== $value));

        return $browser->getResponse();
    }

    /** @param \Closure(): mixed $do */
    private function whenARequestIsWritten(\Closure $do, string $event = Events::postPersist): void
    {
        $listener = new readonly class($do) {
            /** @param \Closure(): mixed $do */
            public function __construct(private \Closure $do)
            {
            }

            /** @param array{0: LifecycleEventArgs<EntityManagerInterface>} $arguments */
            public function __call(string $event, array $arguments): void
            {
                if ($arguments[0]->getObject() instanceof ContactRequest) {
                    ($this->do)();
                }
            }
        };
        self::getContainer()->get(EntityManagerInterface::class)->getEventManager()->addEventListener($event, $listener);
    }

    /** @return array<string, mixed> what a browser sends when the visitor presses the button again */
    private function filled(Crawler $crawler): array
    {
        $form = $crawler->filter('form')->getNode(0);
        self::assertInstanceOf(\DOMElement::class, $form);

        return new Form($form, 'http://localhost/contact')->getPhpValues();
    }

    private function hidden(Crawler $crawler, string $name): string
    {
        return (string) $crawler->filter('input[type="hidden"][name="' . $name . '"]')->attr('value');
    }

    /** `no-store`, the R-95-33 headers, a CSP without `unsafe-inline` whose nonce is the one of the page's `<style>`, and no cookie (R-95-38). */
    private function assertSecured(Response $response, bool $page = true): void
    {
        self::assertStringContainsString('no-store', (string) $response->headers->get('Cache-Control'));
        self::assertSame(['nosniff', 'DENY', 'strict-origin-when-cross-origin', 'camera=(), microphone=(), geolocation=()'], [$response->headers->get('X-Content-Type-Options'), $response->headers->get('X-Frame-Options'), $response->headers->get('Referrer-Policy'), $response->headers->get('Permissions-Policy')]);
        self::assertSame([], $response->headers->getCookies());
        self::assertFalse($response->headers->has('Set-Cookie'));
        $csp = (string) $response->headers->get('Content-Security-Policy');
        self::assertStringNotContainsString('unsafe-inline', $csp);
        self::assertStringContainsString("frame-ancestors 'none'", $csp);

        if ($page) {
            self::assertSame(1, preg_match("/style-src 'nonce-([0-9a-f]{32})'/", $csp, $nonce));
            self::assertSame(1, preg_match_all('/<style nonce="([0-9a-f]+)">/', (string) $response->getContent(), $styles));
            self::assertSame([$nonce[1] ?? ''], $styles[1]);
        }
    }
}
