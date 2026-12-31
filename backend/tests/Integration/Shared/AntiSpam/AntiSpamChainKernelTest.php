<?php

declare(strict_types=1);

namespace App\Tests\Integration\Shared\AntiSpam;

use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Domain\MailIntentId;
use App\Core\Shared\Application\AntiSpam\AntiSpamChain;
use App\Core\Shared\Application\AntiSpam\BudgetCheck;
use App\Core\Shared\Application\AntiSpam\ChallengeCheck;
use App\Core\Shared\Application\AntiSpam\DuplicateCheck;
use App\Core\Shared\Application\AntiSpam\HeuristicCheck;
use App\Core\Shared\Application\AntiSpam\HoneypotCheck;
use App\Core\Shared\Application\AntiSpam\RateLimitCheck;
use App\Core\Shared\Application\AntiSpam\Result;
use App\Core\Shared\Application\AntiSpam\Submission;
use App\Core\Shared\Application\AntiSpam\TokenCheck;
use App\Core\Shared\Application\AntiSpam\ValidationCheck;
use App\Core\Shared\Application\AntiSpam\Verdict;
use App\Core\Shared\Infrastructure\RateLimit\DbalLimiterStorage;
use App\Core\Site\Domain\Settings;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\BrokenStorage;
use App\Tests\Support\FormTokenHelpers;
use App\Tests\Support\ProbeIntakeCounter;
use App\Tests\Support\ProbeKernel;
use App\Tests\Support\SettingsEdit;
use Doctrine\DBAL\Connection;
use Doctrine\ORM\EntityManagerInterface;
use Monolog\Handler\TestHandler;
use Monolog\Level;
use Monolog\LogRecord;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\KernelInterface;

/**
 * The wired chain on the real kernel: order from the configuration, the limiter on the database storage of the selected
 * engine, the budgets from the settings row, fail open with a broken storage, and the canaries of every verdict (R-95-70).
 */
#[Group('critical')]
final class AntiSpamChainKernelTest extends KernelTestCase
{
    use FormTokenHelpers;

    private const string CLIENT = '203.0.113.77';

    private const string EMAIL = 'canary-visitor-7f3a@example.invalid';

    private const string MESSAGE = 'canary-message-9c1d I would like to know more about your offer.';

    #[\Override]
    protected function tearDown(): void
    {
        ProbeIntakeCounter::$accepted = 0;
        parent::tearDown();
    }

    public function testTheConfiguredOrderIsHoneypotTokenLimitsBudgetsDuplicateValidationHeuristicChallenge(): void
    {
        $chain = $this->chain();

        self::assertSame([HoneypotCheck::class, TokenCheck::class, RateLimitCheck::class, BudgetCheck::class, DuplicateCheck::class, ValidationCheck::class, HeuristicCheck::class, ChallengeCheck::class], $chain->order());
    }

    public function testOneTokenCarriesTwoSubmissionsAndNoSingleUseStoreExists(): void
    {
        $this->seed();
        $token = self::forge(self::now() - 60, self::now() - 60);

        self::assertSame(Result::Ok, $this->check($token)->result);
        self::assertSame(Result::Ok, $this->check($token, ['message' => 'A second, different message with the same token.'])->result);
        // Replay is not a goal of the token (R-95-11): the former single-use table is gone on every engine.
        self::assertNotContains('used_form_tokens', self::getContainer()->get(Connection::class)->createSchemaManager()->introspectTableNames());
    }

    public function testForgedExpiredAndTooFastTokensAreRefusedBeforeTheLimiterAndRefreshKeepsTs0(): void
    {
        $this->seed();
        $now = self::now();
        $forged = ['ts0' => $now - 60, 'ts' => $now - 60, 'nonce' => str_repeat('a', 32), 'sig' => str_repeat('0', 64)];

        self::assertSame(['invalid', 'token_invalid'], $this->outcome($this->check($forged)));
        self::assertSame(['invalid', 'token_invalid'], $this->outcome($this->check(self::forge($now + 6, $now + 6))));
        self::assertSame(['invalid', 'token_invalid'], $this->outcome($this->check(self::forge($now - 10, $now - 20))));
        self::assertSame(['invalid', 'token_invalid'], $this->outcome($this->check(self::forge($now - 60, $now - 60, 'comment'))));
        self::assertSame(['expired', 'token_expired'], $this->outcome($this->check(self::forge($now - 7201, $now - 7201))));
        self::assertSame(['dropped', 'too_fast'], $this->outcome($this->check(self::forge($now - 2, $now - 2))));
        self::assertSame(['dropped', 'honeypot'], $this->outcome($this->check(self::forge($now - 60, $now - 60), ['hp' => 'x'])));
        // None of the above reached the limiter: no state was written.
        self::assertSame(0, (int) self::getContainer()->get(Connection::class)->fetchOne('SELECT COUNT(*) FROM rate_limit_states'));

        // Refreshed at 61 and at 121 minutes: the old `ts0` stays, the fresh `ts` is valid, the minimum time is not applied again.
        foreach ([3660, 7260] as $age) {
            $refreshed = self::forge($now - $age, $now);
            self::assertSame($now - $age, $refreshed['ts0']);
            self::assertSame(Result::Ok, $this->check($refreshed)->result);
        }
    }

    public function testTheSixthSubmissionOfAClientIsRateLimitedOnTheDatabaseStorageAndAForgedForwardingHeaderChangesNothing(): void
    {
        $startedAt = microtime(true);
        $this->seed();
        $results = [];

        for ($i = 1; $i <= 6; ++$i) {
            $request = Request::create('/api/contact', 'POST', server: ['REMOTE_ADDR' => self::CLIENT, 'HTTP_X_FORWARDED_FOR' => '198.51.100.' . $i, 'HTTP_X_REAL_IP' => '192.0.2.' . $i]);
            $results[] = $this->chain()->check(Submission::fromRequest($request, 'contact', $this->payload(self::forge(self::now() - 60, self::now() - 60), ['email' => 'v' . $i . '@example.org'])));
        }

        self::assertSame(array_fill(0, 5, Result::Ok), array_map(static fn (Verdict $v): Result => $v->result, \array_slice($results, 0, 5)));
        self::assertSame(['rate_limited', 'client'], $this->outcome($results[5]));
        self::assertGreaterThan(0, $results[5]->retryAfter);
        // Symfony rounds the retry timestamp up; the request budget remains five per hour.
        self::assertGreaterThanOrEqual(3600 - (int) ceil(microtime(true) - $startedAt), $results[5]->retryAfter);
        self::assertLessThanOrEqual(3601, $results[5]->retryAfter);

        // Three submissions of one e-mail address in any case from three clients, the fourth is limited per e-mail.
        foreach (['Same@Example.org', 'same@example.org', ' SAME@EXAMPLE.ORG'] as $i => $email) {
            self::assertSame(Result::Ok, $this->check(self::forge(self::now() - 60, self::now() - 60), ['email' => $email], '198.51.100.' . ($i + 1))->result);
        }
        self::assertSame(['rate_limited', 'email'], $this->outcome($this->check(self::forge(self::now() - 60, self::now() - 60), ['email' => 'same@example.org'], '198.51.100.9')));
        // The state rows carry the HMAC keys, never the address or the e-mail.
        $ids = implode(' ', self::getContainer()->get(Connection::class)->fetchFirstColumn('SELECT id FROM rate_limit_states'));
        self::assertNotSame('', $ids);
        self::assertStringNotContainsString(self::CLIENT, $ids);
        self::assertStringNotContainsString('example', $ids);
    }

    public function testABrokenLimiterStorageFailsOpenWithOneWarningWithoutAddressOrEmail(): void
    {
        $this->seed();
        self::getContainer()->set(DbalLimiterStorage::class, new BrokenStorage(BrokenStorage::READS));
        $handler = $this->handler();

        $verdict = $this->check(self::forge(self::now() - 60, self::now() - 60));

        self::assertSame(Result::Ok, $verdict->result);
        $warnings = array_values(array_filter($handler->getRecords(), static fn (LogRecord $record): bool => Level::Warning === $record->level));
        self::assertCount(1, $warnings);
        self::assertSame('abuse', $warnings[0]->channel);
        self::assertSame(['event' => 'contact_submission', 'result' => 'store_unavailable'], array_intersect_key($warnings[0]->context, ['event' => 1, 'result' => 1]));
        $logged = $this->formatted($handler);
        self::assertStringNotContainsString(self::CLIENT, $logged);
        self::assertStringNotContainsString('canary-visitor', $logged);
        self::assertStringNotContainsString('canary-storage-down-dsn', $logged);
        self::assertStringNotContainsString('hunter2', $logged);
    }

    public function testTheBudgetsComeFromTheSettingsRowAndChangeWithIt(): void
    {
        $this->seed();
        ProbeIntakeCounter::$accepted = 3;
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $settings = $em->find(Settings::class, 1);
        self::assertInstanceOf(Settings::class, $settings);

        self::assertSame(Result::Ok, $this->check(self::forge(self::now() - 60, self::now() - 60))->result);

        SettingsEdit::apply($settings, budgetIntakePerHour: 3);
        $em->flush();
        $verdict = $this->check(self::forge(self::now() - 60, self::now() - 60), ['email' => 'second@example.org']);
        self::assertSame(['budget_exceeded', 'intake'], $this->outcome($verdict));
        self::assertSame(BudgetCheck::RETRY_AFTER, $verdict->retryAfter);

        SettingsEdit::apply($settings, budgetIntakePerHour: 4, antispamSpamWords: ['offer']);
        $em->flush();
        self::assertSame(['spam', 'spam_word'], $this->outcome($this->check(self::forge(self::now() - 60, self::now() - 60), ['email' => 'third@example.org'])));
        // The challenge switch without a verifier admits the submission with a warning instead of blocking visitors.
        SettingsEdit::apply($settings, antispamSpamWords: [], antispamChallenge: 'contact');
        $em->flush();
        $handler = $this->handler();
        self::assertSame(Result::Ok, $this->check(self::forge(self::now() - 60, self::now() - 60), ['email' => 'fourth@example.org'])->result);
        self::assertSame(['not_installed'], array_map(static fn (LogRecord $record): mixed => $record->context['result'], array_values(array_filter($handler->getRecords(), static fn (LogRecord $record): bool => Level::Warning === $record->level))));
    }

    public function testQueuedMailIntentsUpToTheQueueMaxOfTheSettingsRowRejectTheIntake(): void
    {
        $this->seed();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $settings = $em->find(Settings::class, 1);
        self::assertInstanceOf(Settings::class, $settings);
        SettingsEdit::apply($settings, budgetQueueMax: 3);
        $em->flush();
        $now = new \DateTimeImmutable('2031-03-04 09:59:00', new \DateTimeZone('UTC'));

        // Two queued intents: one below the threshold, the submission is accepted.
        foreach (['a@example.org', 'b@example.org'] as $address) {
            $em->persist(MailIntent::queue('contact', 'request-1', 'operator', $address, [], $now));
        }
        $em->flush();
        self::assertSame(Result::Ok, $this->check(self::forge(self::now() - 60, self::now() - 60))->result);

        // The third queued intent reaches queueMax: budget_exceeded with Retry-After, and nothing else is consulted.
        $em->persist(MailIntent::queue('contact', 'request-1', 'operator', 'c@example.org', [], $now));
        $em->flush();
        $verdict = $this->check(self::forge(self::now() - 60, self::now() - 60), ['email' => 'second@example.org']);
        self::assertSame(['budget_exceeded', 'queue'], $this->outcome($verdict));
        self::assertSame(BudgetCheck::RETRY_AFTER, $verdict->retryAfter);

        // An intent that left the queue (claimed by a worker) no longer counts; the row decides the limit.
        $claimed = $em->find(MailIntent::class, MailIntentId::derive('contact', 'request-1', 'operator', 'c@example.org'));
        self::assertInstanceOf(MailIntent::class, $claimed);
        self::assertTrue($claimed->claim('worker-1', $now, 600));
        $em->flush();
        self::assertSame(Result::Ok, $this->check(self::forge(self::now() - 60, self::now() - 60), ['email' => 'third@example.org'])->result);
        SettingsEdit::apply($settings, budgetQueueMax: 2);
        $em->flush();
        self::assertSame(['budget_exceeded', 'queue'], $this->outcome($this->check(self::forge(self::now() - 60, self::now() - 60), ['email' => 'fourth@example.org'])));
    }

    public function testNoVerdictLeaksAddressEmailMessageOrTokenIntoTheLog(): void
    {
        $this->seed();
        $handler = $this->handler();
        $now = self::now();
        $valid = self::forge($now - 60, $now - 60);
        $cases = [
            ['dropped', $valid, ['hp' => 'canary-honeypot-1b2c']],
            ['dropped', self::forge($now - 1, $now - 1), []],
            ['invalid', ['ts0' => $now - 60, 'ts' => $now - 60, 'nonce' => str_repeat('b', 32), 'sig' => str_repeat('c', 64)], []],
            ['expired', self::forge($now - 9000, $now - 9000), []],
            ['spam', $valid, ['message' => 'canary-links-3d4e https://a.example https://b.example https://c.example']],
            ['ok', $valid, []],
        ];

        foreach ($cases as [$expected, $token, $overrides]) {
            self::assertSame($expected, $this->check($token, $overrides)->result->value);
        }

        $records = $handler->getRecords();
        $abuse = array_values(array_filter($records, static fn (LogRecord $record): bool => 'abuse' === $record->channel));
        self::assertCount(5, $abuse);
        self::assertSame(['dropped', 'dropped', 'invalid', 'expired', 'spam'], array_map(static fn (LogRecord $record): mixed => $record->context['result'], $abuse));
        self::assertSame(['honeypot', 'too_fast', 'token_invalid', 'token_expired', 'links'], array_map(static fn (LogRecord $record): mixed => $record->context['reason'], $abuse));
        $logged = $this->formatted($handler);

        foreach ([self::CLIENT, 'canary-visitor', 'canary-message', 'canary-honeypot', 'canary-links', $valid['sig'], $valid['nonce'], (string) $valid['ts0'], 'example.invalid'] as $canary) {
            self::assertStringNotContainsString($canary, $logged, $canary);
        }
    }

    /**
     * @param array<mixed> $options
     */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ProbeKernel('test', true);
    }

    private function seed(): void
    {
        self::getContainer()->get(SettingsSeeder::class)->seed();
    }

    private function chain(): AntiSpamChain
    {
        $chain = $this->probe(ProbeKernel::ALIAS_ANTI_SPAM);
        self::assertInstanceOf(AntiSpamChain::class, $chain);

        return $chain;
    }

    /** Reads a public alias that only the probe kernel defines, so it is unknown to the static container analysis. */
    private function probe(string $alias): object
    {
        return self::getContainer()->get($alias);
    }

    /**
     * @param array<string, mixed> $token
     * @param array<string, mixed> $overrides
     */
    private function check(array $token, array $overrides = [], string $client = self::CLIENT): Verdict
    {
        return $this->chain()->check(Submission::fromPayload('contact', $client, $this->payload($token, $overrides)));
    }

    /**
     * @param array<string, mixed> $token
     * @param array<string, mixed> $overrides
     *
     * @return array<string, mixed>
     */
    private function payload(array $token, array $overrides = []): array
    {
        return $overrides + $token + ['name' => 'Visitor', 'email' => self::EMAIL, 'subject' => 'Question', 'message' => self::MESSAGE, 'consent' => true, 'locale' => 'en', 'hp' => ''];
    }

    /** @return array{string, string} */
    private function outcome(Verdict $verdict): array
    {
        return [$verdict->result->value, $verdict->reason];
    }

    private function handler(): TestHandler
    {
        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);
        $handler->clear();

        return $handler;
    }

    private function formatted(TestHandler $handler): string
    {
        $formatter = new \Monolog\Formatter\JsonFormatter();

        return implode("\n", array_map($formatter->format(...), $handler->getRecords()));
    }
}
