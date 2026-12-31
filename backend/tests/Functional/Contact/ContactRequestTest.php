<?php

declare(strict_types=1);

namespace App\Tests\Functional\Contact;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Shared\Application\AntiSpam\BudgetCheck;
use App\Core\Shared\Application\AntiSpam\ClientKey;
use App\Core\Site\Domain\Settings;
use App\Tests\Support\ContactAcknowledgementKernel;
use App\Tests\Support\ContactRequests;
use App\Tests\Support\SettingsEdit;
use Doctrine\ORM\EntityManagerInterface;
use Monolog\Formatter\JsonFormatter;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\HttpKernel\KernelInterface;

/**
 * `POST /api/contact` on the real kernel (R-31-02, R-31-06, R-95-62): what the tests observe are rows of `contact_request`
 * and `messenger_messages`, the limiter table and the log, not only status codes.
 */
#[Group('critical')]
final class ContactRequestTest extends ApiTestCase
{
    use ContactRequests;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    private static bool $requireAcknowledgement = false;

    #[\Override]
    protected function tearDown(): void
    {
        self::$requireAcknowledgement = false;
        parent::tearDown();
    }

    public function testAValidRequestIsStoredOnceAsNewWithTheClientOnlyAsAHash(): void
    {
        $client = $this->client();

        $response = $this->post($client, $this->payload($this->token(), ['subject' => ' Question ', 'locale' => 'de', 'extra' => ['starter_undeclared_key' => 'dropped']]));

        self::assertResponseStatusCodeSame(202);
        self::assertStringStartsWith('application/json', $response->getHeaders()['content-type'][0]);
        self::assertSame(['status' => 'accepted'], $response->toArray());
        $rows = $this->rows();
        self::assertCount(1, $rows);
        self::assertSame([self::CLIENT_NAME, self::CLIENT_EMAIL, 'Question', self::CLIENT_MESSAGE, 'de', 'new'], [$rows[0]['name'], $rows[0]['email'], $rows[0]['subject'], $rows[0]['message'], $rows[0]['locale'], $rows[0]['status']]);
        self::assertMatchesRegularExpression('/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/', (string) $rows[0]['id']);
        self::assertSame(self::getContainer()->get(ClientKey::class)->hash('127.0.0.1'), $rows[0]['ip_hash'], 'The client address is stored only as its HMAC (R-95-17).');
        self::assertSame([], json_decode((string) $rows[0]['extra'], true), 'An undeclared extra key is dropped whatever extensions a build-out registers (R-31-04).');
        self::assertSame(0, $this->rowsIn('messenger_messages'), 'Without an operator there are no contact recipients, so nothing is queued.');

        // An unsupported locale falls back to the site default; a missing subject is null.
        $this->post($client, $this->payload($this->token(), ['locale' => 'xx', 'email' => 'second@example.org', 'message' => 'A second message with an unsupported locale and no subject.', 'subject' => null]));
        self::assertResponseStatusCodeSame(202);
        $rows = $this->rows();
        self::assertSame(['en', null], [$rows[1]['locale'], $rows[1]['subject']]);
    }

    public function testDefaultNoticeAcceptsMissingFalseAndLegacyTrueAndStoresEachRequestOnceWithoutAcknowledgement(): void
    {
        $client = $this->client();
        self::getContainer()->get(\App\Core\Site\Infrastructure\Persistence\OperatorSeeder::class)->seed();

        foreach ([null, false, true] as $i => $value) {
            $body = $this->payload($this->token(), ['email' => 'notice' . $i . '@example.org', 'message' => 'A distinct privacy notice request number ' . $i, 'consent' => $value]);

            if (null === $value) {
                unset($body['consent']);
            }
            $this->post($client, $body);
            self::assertResponseStatusCodeSame(202);
            self::assertSame($i + 1, $this->rowsIn('contact_request'));
            self::assertSame($i + 1, $this->rowsIn('mail_intent'));
            self::assertSame([], json_decode((string) $this->rows()[$i]['extra'], true));
        }
        $mail = $this->connection()->fetchAllAssociative('SELECT payload FROM mail_intent');
        self::assertStringNotContainsString('consent', json_encode($mail, \JSON_THROW_ON_ERROR));
        self::assertStringNotContainsString('acknowledgement', json_encode($mail, \JSON_THROW_ON_ERROR));
    }

    public function testEnabledAcknowledgementRefusesMissingFalseAndNonBooleanValuesWithoutRequestsOrMail(): void
    {
        self::$requireAcknowledgement = true;
        $client = $this->client();
        self::getContainer()->get(\App\Core\Site\Infrastructure\Persistence\OperatorSeeder::class)->seed();

        foreach ([null, false, 'true', 1] as $i => $value) {
            $body = $this->payload($this->token(), ['email' => 'required' . $i . '@example.org', 'consent' => $value]);

            if (null === $value) {
                unset($body['consent']);
            }
            $response = $this->post($client, $body);
            self::assertResponseStatusCodeSame(422);
            self::assertSame([['field' => 'consent', 'code' => 'required']], $response->toArray(false)['violations']);
            self::assertSame(0, $this->rowsIn('contact_request'));
            self::assertSame(0, $this->rowsIn('mail_intent'));
            self::assertSame(0, $this->rowsIn('messenger_messages'));
        }
        $this->post($client, $this->payload($this->token(), ['email' => 'acknowledged@example.org']));
        self::assertResponseStatusCodeSame(202);
        self::assertSame(1, $this->rowsIn('contact_request'));
        self::assertSame(1, $this->rowsIn('mail_intent'));
    }

    public function testAcceptedHoneypotTooFastDoublePostAndSpamAnswerTheIdentical202(): void
    {
        $client = $this->client();
        $now = self::now();
        $cases = [
            'accepted' => $this->payload($this->token()),
            'honeypot' => $this->payload($this->token(), ['hp' => 'canary-honeypot-1b2c', 'email' => 'honeypot@example.org']),
            'too_fast' => $this->payload(self::forge($now - 1, $now - 1), ['email' => 'fast@example.org']),
            'double'   => $this->payload($this->token()),
            'spam'     => $this->payload($this->token(), ['email' => 'spam@example.org', 'message' => 'canary-links-3d4e https://a.example https://b.example https://c.example']),
        ];
        $answers = [];

        foreach ($cases as $case => $payload) {
            $response = $this->post($client, $payload);
            $headers = $response->getHeaders(false);
            unset($headers['date']);
            $answers[$case] = ['status' => $response->getStatusCode(), 'body' => $response->getContent(false), 'headers' => $headers];
        }

        self::assertSame(202, $answers['accepted']['status']);

        foreach ($answers as $case => $answer) {
            self::assertSame($answers['accepted'], $answer, $case);
        }
        $rows = $this->rows();
        self::assertSame(['new', 'spam'], array_column($rows, 'status'), 'Honeypot, too fast and the double POST store nothing; spam is quarantined (R-95-10, R-95-13).');
        self::assertSame([self::CLIENT_EMAIL, 'spam@example.org'], array_column($rows, 'email'));
    }

    public function testAForgedFutureForeignOrMissingTokenIsRefusedBeforeTheBodyAndNothingIsStored(): void
    {
        $client = $this->client();
        $now = self::now();
        $tokens = [
            'forged'  => ['ts0' => $now - 60, 'ts' => $now - 60, 'nonce' => str_repeat('a', 32), 'sig' => str_repeat('0', 64)],
            'future'  => self::forge($now + 60, $now + 60),
            'foreign' => self::forge($now - 60, $now - 60, 'comment'),
            'missing' => [],
        ];

        foreach ($tokens as $case => $token) {
            // The body is invalid too (short name, no consent): the token verdict wins, so the order is observable (R-31-02).
            $response = $this->post($client, $this->payload($token, ['name' => 'X', 'consent' => false]));

            self::assertResponseStatusCodeSame(422, $case);
            self::assertResponseHeaderSame('content-type', 'application/problem+json');
            self::assertSame(['type' => 'about:blank', 'title' => 'Unprocessable Content', 'status' => 422, 'detail' => 'The request could not be processed.', 'code' => 'token_invalid'], $response->toArray(false), $case);
        }

        self::assertSame(0, $this->rowsIn('contact_request'));
        self::assertSame(0, $this->rowsIn('rate_limit_states'), 'A refused token never reaches the limiter.');
    }

    public function testAnExpiredTokenAnswersTokenExpiredAndTheRefreshFlowStoresExactlyOneRowPerRequest(): void
    {
        $client = $this->client();
        $now = self::now();

        // Refresh at 61 minutes: the form fetches a new token with its old one and sends it; exactly one row.
        $old = self::forge($now - 3660, $now - 3660);
        $fresh = $client->request('GET', '/api/forms/token?' . http_build_query(['form' => 'contact'] + $old), ['headers' => ['Accept' => 'application/json']])->toArray();
        self::assertSame($old['ts0'], $fresh['ts0']);
        $this->post($client, $this->payload($fresh));
        self::assertResponseStatusCodeSame(202);
        self::assertSame(1, $this->rowsIn('contact_request'));

        // At 121 minutes the token is expired: 422 token_expired and nothing stored; the renewed token keeps ts0 and the resend stores exactly one more row.
        $expired = self::forge($now - 7260, $now - 7260);
        $second = ['message' => 'A second message, sent again after the token expired.'];
        $response = $this->post($client, $this->payload($expired, $second));
        self::assertResponseStatusCodeSame(422);
        self::assertSame('token_expired', $response->toArray(false)['code']);
        self::assertSame(1, $this->rowsIn('contact_request'));
        $renewed = $client->request('GET', '/api/forms/token?' . http_build_query(['form' => 'contact'] + $expired), ['headers' => ['Accept' => 'application/json']])->toArray();
        self::assertSame($expired['ts0'], $renewed['ts0']);
        $this->post($client, $this->payload($renewed, $second));
        self::assertResponseStatusCodeSame(202);
        self::assertSame(2, $this->rowsIn('contact_request'));

        // The same token carries another, different request: replay is not a goal of the token (R-95-11).
        $this->post($client, $this->payload($renewed, ['message' => 'A third message with the same token, which is allowed.']));
        self::assertResponseStatusCodeSame(202);
        self::assertSame(3, $this->rowsIn('contact_request'));
    }

    public function testTheSixthRequestOfAClientIsRateLimitedBeforeValidation(): void
    {
        $startedAt = microtime(true);
        $client = $this->client();

        for ($i = 1; $i <= 5; ++$i) {
            $this->post($client, $this->payload($this->token(), ['email' => 'visitor' . $i . '@example.org', 'message' => 'Message number ' . $i . ' from the same client, different content each time.']));
            self::assertResponseStatusCodeSame(202, (string) $i);
        }

        // The sixth carries an invalid body too: the limit answers first (R-31-02).
        $response = $this->post($client, $this->payload($this->token(), ['email' => 'visitor6@example.org', 'name' => 'X', 'consent' => false]));

        self::assertResponseStatusCodeSame(429);
        self::assertResponseHeaderSame('content-type', 'application/problem+json');
        $retryAfter = (int) $response->getHeaders(false)['retry-after'][0];
        self::assertGreaterThan(0, $retryAfter);
        // Symfony rounds the retry timestamp up; the request budget remains five per hour.
        self::assertGreaterThanOrEqual(3600 - (int) ceil(microtime(true) - $startedAt), $retryAfter);
        self::assertLessThanOrEqual(3601, $retryAfter);
        self::assertSame(['type' => 'about:blank', 'title' => 'Too Many Requests', 'status' => 429, 'detail' => 'Too many requests. Please try again later.', 'code' => 'rate_limited'], $response->toArray(false));
        self::assertSame(5, $this->rowsIn('contact_request'));
    }

    public function testAnExhaustedIntakeOrQueueBudgetAnswers429WithRetryAfter(): void
    {
        $client = $this->client();
        $client->disableReboot();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $settings = $em->find(Settings::class, 1);
        self::assertInstanceOf(Settings::class, $settings);
        SettingsEdit::apply($settings, budgetIntakePerHour: 1);
        $em->flush();

        $this->post($client, $this->payload($this->token()));
        self::assertResponseStatusCodeSame(202);
        $response = $this->post($client, $this->payload($this->token(), ['email' => 'second@example.org', 'message' => 'Another message; the intake budget of the hour is used up.']));

        self::assertResponseStatusCodeSame(429);
        self::assertResponseHeaderSame('retry-after', (string) BudgetCheck::RETRY_AFTER);
        self::assertSame('rate_limited', $response->toArray(false)['code']);
        self::assertSame(['new'], array_column($this->rows(), 'status'), 'The accepted row counts, the refused one is not stored.');

        // Queued mail intents up to queueMax refuse the intake as well (R-95-18).
        SettingsEdit::apply($settings, budgetIntakePerHour: 50, budgetQueueMax: 1);
        $em->persist(MailIntent::queue('contact-operator', 'request-1', 'operator', 'office@example.org', [], new \DateTimeImmutable()));
        $em->flush();
        $this->post($client, $this->payload($this->token(), ['email' => 'third@example.org', 'message' => 'Another message; the queue is full now.']));

        self::assertResponseStatusCodeSame(429);
        self::assertResponseHeaderSame('retry-after', (string) BudgetCheck::RETRY_AFTER);
        self::assertSame(1, $this->rowsIn('contact_request'));
    }

    public function testADoublePostWithinSixtySecondsStoresNoSecondRowWhileDifferentContentOrAnotherClientIsStored(): void
    {
        $client = $this->client();

        $this->post($client, $this->payload($this->token()));
        $this->post($client, $this->payload($this->token()));
        self::assertResponseStatusCodeSame(202);
        self::assertSame(1, $this->rowsIn('contact_request'), 'The same client and content within 60 s is a double POST (R-95-11).');

        $this->post($client, $this->payload($this->token(), ['message' => 'A different message from the same client within the window.']));
        self::assertSame(2, $this->rowsIn('contact_request'));
        $this->post($client, $this->payload($this->token(), ['email' => 'other@example.org']), ['REMOTE_ADDR' => '203.0.113.77']);
        self::assertSame(3, $this->rowsIn('contact_request'));
        $rows = $this->rows();
        self::assertCount(2, array_unique(array_column($rows, 'ip_hash')));
        self::assertSame($rows[0]['content_hash'], $rows[1]['content_hash'] === $rows[0]['content_hash'] ? 'never' : $rows[0]['content_hash'], 'Different content, different hash.');
    }

    public function testViolationsNameFieldAndCodeAndNeverEchoTheInput(): void
    {
        self::$requireAcknowledgement = true;
        $client = $this->client();
        $crlf = "canary-crlf-5e6f@example.invalid\r\nBcc: victim@example.invalid";

        $response = $this->post($client, $this->payload($this->token(), ['name' => 'X', 'email' => $crlf, 'subject' => str_repeat('s', 151), 'message' => 'too short', 'consent' => 'true']));

        self::assertResponseStatusCodeSame(422);
        self::assertResponseHeaderSame('content-type', 'application/problem+json');
        $problem = $response->toArray(false);
        self::assertSame('validation', $problem['code']);
        self::assertSame([['field' => 'name', 'code' => 'too_short'], ['field' => 'email', 'code' => 'invalid'], ['field' => 'subject', 'code' => 'too_long'], ['field' => 'message', 'code' => 'too_short'], ['field' => 'consent', 'code' => 'required']], $problem['violations']);

        foreach (['canary-crlf', 'victim', 'too short', 'sss', 'X'] as $input) {
            self::assertStringNotContainsString($input, $response->getContent(false));
        }

        // Missing fields are required; a control character in the name and an over-long message are refused; a missing consent too.
        $response = $this->post($client, ['name' => "Eve\u{0}", 'message' => str_repeat('m', 5001)] + $this->token());
        self::assertResponseStatusCodeSame(422);
        self::assertSame([['field' => 'name', 'code' => 'invalid'], ['field' => 'email', 'code' => 'required'], ['field' => 'message', 'code' => 'too_long'], ['field' => 'consent', 'code' => 'required']], $response->toArray(false)['violations']);
        $response = $this->post($client, $this->token());
        self::assertSame([['field' => 'name', 'code' => 'required'], ['field' => 'email', 'code' => 'required'], ['field' => 'message', 'code' => 'required'], ['field' => 'consent', 'code' => 'required']], $response->toArray(false)['violations']);
        self::assertSame(0, $this->rowsIn('contact_request'));
    }

    public function testOtherContentTypesMalformedJsonAndOversizedBodiesAreRefusedWithoutStoringOrCountingAnything(): void
    {
        $client = $this->client();
        $json = json_encode($this->payload($this->token()), \JSON_THROW_ON_ERROR);

        foreach (['text/plain', 'application/x-www-form-urlencoded', 'application/jsonx', ''] as $type) {
            $client->request('POST', '/api/contact', ['body' => $json, 'headers' => ['Accept' => 'application/json', 'Content-Type' => $type]]);
            self::assertResponseStatusCodeSame(415, $type);
            self::assertResponseHeaderSame('content-type', 'application/problem+json');
        }

        foreach (['{"name":', '"a string"', '[]'] as $body) {
            $client->request('POST', '/api/contact', ['body' => $body, 'headers' => ['Accept' => 'application/json', 'Content-Type' => 'application/json']]);
            self::assertResponseStatusCodeSame('[]' === $body ? 422 : 400, $body);
        }
        $client->request('POST', '/api/contact', ['body' => json_encode($this->payload($this->token(), ['message' => str_repeat('m', 70000)]), \JSON_THROW_ON_ERROR), 'headers' => ['Accept' => 'application/json', 'Content-Type' => 'application/json; charset=utf-8']]);
        self::assertResponseStatusCodeSame(413);

        self::assertSame(0, $this->rowsIn('contact_request'));
        self::assertSame(0, $this->rowsIn('rate_limit_states'), 'Nothing but the empty JSON array reached the chain, and that one failed at the token.');
        $client->request('GET', '/api/contact', ['headers' => ['Accept' => 'application/json']]);
        self::assertResponseStatusCodeSame(405);
    }

    public function testNoFieldAddressOrTokenOfARequestReachesTheLog(): void
    {
        $client = $this->client();
        $client->disableReboot();
        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);
        $handler->clear();
        $token = $this->token();
        $address = '203.0.113.77';

        $this->post($client, $this->payload($token), ['REMOTE_ADDR' => $address]);
        $this->post($client, $this->payload($token, ['hp' => 'canary-honeypot-1b2c']), ['REMOTE_ADDR' => $address]);
        $this->post($client, $this->payload($token, ['name' => 'X']), ['REMOTE_ADDR' => $address]);
        self::assertSame(1, $this->rowsIn('contact_request'));

        $records = $handler->getRecords();
        self::assertNotEmpty($records);
        $logged = implode("\n", array_map(new JsonFormatter()->format(...), $records));

        foreach ([self::CLIENT_EMAIL, 'canary-visitor', 'canary-message', 'Canary Visitor', 'canary-honeypot', $address, $token['sig'], $token['nonce'], (string) $token['ts0']] as $canary) {
            self::assertStringNotContainsString($canary, $logged, $canary);
        }
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ContactAcknowledgementKernel(self::$requireAcknowledgement);
    }

}
