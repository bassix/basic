<?php

declare(strict_types=1);

namespace App\Tests\Functional\Newsletter;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Newsletter\Application\CampaignAudience;
use App\Core\Newsletter\Application\ImportSubscribers;
use App\Core\Newsletter\Application\ManageSubscribers;
use App\Core\Newsletter\Application\NewsletterBudgets;
use App\Core\Newsletter\Application\NewsletterErasures;
use App\Core\Newsletter\Application\NewsletterLists;
use App\Core\Newsletter\Application\NewsletterTokens;
use App\Core\Newsletter\Application\SendWaitingConfirmations;
use App\Core\Newsletter\Application\UnsubscribeSubscriber;
use App\Core\Newsletter\Domain\NewsletterList;
use App\Core\Shared\Application\QueueBacklog;
use App\Core\Shared\Application\Rejected;
use App\Tests\Support\MailWorker;
use App\Tests\Support\MutableClock;
use App\Tests\Support\NewsletterSignups;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;

/** Returning visitors keep their history, but need a new link before they are campaign recipients again. */
#[Group('critical')]
final class NewsletterResubscribeTest extends ApiTestCase
{
    use NewsletterSignups;

    private const string ADDRESS = 'returning@example.org';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testFreshConfirmationRecordsNewConsentAndListsWithoutDeletingTheWithdrawal(): void
    {
        $client = $this->signupClient();
        $clock = $this->controlledClock();
        $lists = self::getContainer()->get(NewsletterLists::class);
        $news = '01900000-0000-7000-8000-000000000001';
        $old = '01900000-0000-7000-8000-000000000002';
        $updates = '01900000-0000-7000-8000-000000000003';

        foreach ([$news => 'news', $old => 'old', $updates => 'updates'] as $id => $key) {
            $lists->save(new NewsletterList($id, $key, ['en' => $key], true, $clock->now()));
        }
        [$subscriber, $oldToken] = $this->withdraw($client, $clock, [$news, $old]);
        $history = self::db()->fetchAllAssociative('SELECT * FROM newsletter_consent ORDER BY id');
        $withdrawnAt = self::db()->fetchOne('SELECT unsubscribed_at FROM newsletter_subscriber WHERE id = ?', [$subscriber]);
        $clock->advance(86400);
        $text = 'I consent again to news and updates.';
        $response = $this->signup($client, $this->signupPayload(self::ADDRESS, ['consentText' => $text, 'locale' => 'de', 'lists' => [$news, $updates]], $clock->now()->getTimestamp(), name: 'Uninvited Replacement'));

        self::assertSame([202, '{"status":"accepted"}'], [$response->getStatusCode(), $response->getContent(false)]);
        self::assertSame([2, 'pending'], [$this->mails(), $this->subscribers()[0]['status']]);
        self::assertSame('Owner Name', $this->subscribers()[0]['name']);
        self::assertFalse(self::getContainer()->get(CampaignAudience::class)->isConfirmed($subscriber));
        self::assertEqualsCanonicalizing([$news, $updates], $lists->listsOf($subscriber));
        self::assertSame($history, self::db()->fetchAllAssociative('SELECT * FROM newsletter_consent ORDER BY id LIMIT ' . \count($history)));
        $newToken = $this->confirmationToken(self::ADDRESS);
        self::assertNotSame($oldToken, $newToken);
        self::assertSame(410, $this->confirm($client, $oldToken));
        $clock->advance(60);
        self::assertSame(204, $this->confirm($client, $newToken));
        self::assertTrue(self::getContainer()->get(CampaignAudience::class)->isConfirmed($subscriber));
        self::assertSame('Owner Name', $this->subscribers()[0]['name']);
        self::assertSame($withdrawnAt, self::db()->fetchOne('SELECT unsubscribed_at FROM newsletter_subscriber WHERE id = ?', [$subscriber]));
        self::assertSame($clock->now()->format('Y-m-d H:i:s'), self::db()->fetchOne('SELECT confirmed_at FROM newsletter_subscriber WHERE id = ?', [$subscriber]));
        self::assertSame([
            ['confirmed', hash('sha256', $text), 'de', 'form', null],
            ['list_joined', hash('sha256', $text), 'de', 'form', 'list:news'],
            ['list_joined', hash('sha256', $text), 'de', 'form', 'list:updates'],
        ], self::db()->fetchAllNumeric('SELECT event, text_version, locale, source, evidence FROM newsletter_consent WHERE occurred_at = ? ORDER BY event, evidence', [$clock->now()->format('Y-m-d H:i:s')]));
        self::assertSame(410, $this->confirm($client, $newToken));
    }

    /** @return iterable<string, array{string}> */
    public static function capacity(): iterable
    {
        yield 'sign-up quota' => ['quota'];

        yield 'mail queue' => ['queue'];
    }

    #[DataProvider('capacity')]
    public function testAReturningRequestWaitsForCapacityAndGetsItsConfirmationLater(string $capacity): void
    {
        $client = $this->signupClient();
        $clock = $this->controlledClock();
        [$subscriber] = $this->withdraw($client, $clock);
        $clock->advance(86401);

        if ('quota' === $capacity) {
            for ($i = 1; $i <= 5; ++$i) {
                $this->signup($client, $this->signupPayload('other' . $i . '@example.org', now: $clock->now()->getTimestamp()), '198.51.100.' . (100 + $i));
            }
        } else {
            // QueueBacklog shares its service with MailIntents: keep the real persistence for both ports.
            for ($i = 1; $i < 250; ++$i) {
                MailWorker::queue(self::getContainer(), address: 'queued' . $i . '@example.org');
            }
            self::assertSame(250, self::getContainer()->get(QueueBacklog::class)->queued());
        }
        $before = $this->mails();
        $this->signup($client, $this->signupPayload(self::ADDRESS, now: $clock->now()->getTimestamp(), name: 'Uninvited Replacement'));
        self::assertResponseStatusCodeSame(202);
        self::assertSame($before, $this->mails());
        self::assertSame('pending', self::db()->fetchOne('SELECT status FROM newsletter_subscriber WHERE id = ?', [$subscriber]));
        self::assertSame('Owner Name', self::db()->fetchOne('SELECT name FROM newsletter_subscriber WHERE id = ?', [$subscriber]));
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_subscriber WHERE id = ? AND confirm_mailed_at IS NULL', [$subscriber]));
        self::assertFalse(self::getContainer()->get(CampaignAudience::class)->isConfirmed($subscriber));
        self::assertSame(0, self::getContainer()->get(SendWaitingConfirmations::class)());

        if ('queue' === $capacity) {
            self::db()->executeStatement("UPDATE mail_intent SET status = 'accepted'");
            self::assertSame(0, self::getContainer()->get(QueueBacklog::class)->queued());
        }
        $clock->advance(3601);
        self::assertSame(1, self::getContainer()->get(SendWaitingConfirmations::class)());
        self::assertSame($before + 1, $this->mails());
        self::assertSame(204, $this->confirm($client, $this->confirmationToken(self::ADDRESS)));
        self::assertTrue(self::getContainer()->get(CampaignAudience::class)->isConfirmed($subscriber));
        self::assertSame('Owner Name', self::db()->fetchOne('SELECT name FROM newsletter_subscriber WHERE id = ?', [$subscriber]));
        self::assertSame(['requested', 'confirmed', 'withdrawn', 'requested', 'confirmed'], self::db()->fetchFirstColumn('SELECT event FROM newsletter_consent WHERE subscriber_id = ? ORDER BY id', [$subscriber]));
    }

    /** @return iterable<string, array{string}> */
    public static function limits(): iterable
    {
        yield 'cooldown' => ['cooldown'];

        yield 'client limit' => ['client'];

        yield 'address limit' => ['email'];

        yield 'global budget' => ['global'];
    }

    #[DataProvider('limits')]
    public function testReturningAddressesCannotBypassTheExistingLimits(string $limit): void
    {
        $client = $this->signupClient();
        $clock = $this->controlledClock();
        [$subscriber] = $this->withdraw($client, $clock);

        if ('cooldown' !== $limit) {
            $clock->advance(86401);
            $budgets = self::getContainer()->get(NewsletterBudgets::class);

            for ($i = 0; $i < 100; ++$i) {
                if ('global' === $limit) {
                    $budgets->admitMail();
                } else {
                    $budgets->admitSignup('client' === $limit ? '198.51.100.10' : '198.51.100.' . (100 + $i), 'email' === $limit ? self::ADDRESS : 'limit' . $i . '@example.org');
                }
            }
        }
        $this->signup($client, $this->signupPayload(self::ADDRESS, now: $clock->now()->getTimestamp()));
        self::assertResponseStatusCodeSame(202);
        self::assertSame([1, 'unsubscribed', 3], [$this->mails(), $this->subscribers()[0]['status'], (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_consent WHERE subscriber_id = ?', [$subscriber])]);
    }

    public function testOnlyFreshConfirmationLiftsTheErasureMarkerForThisAddress(): void
    {
        $client = $this->signupClient();
        $clock = $this->controlledClock();
        $tokens = self::getContainer()->get(NewsletterTokens::class);
        $erasures = self::getContainer()->get(NewsletterErasures::class);
        $addressHash = $tokens->addressHash(self::ADDRESS);
        $otherHash = $tokens->addressHash('other@example.org');
        $erasures->remember($addressHash, $clock->now());
        $erasures->remember($otherHash, $clock->now());
        $report = self::getContainer()->get(ImportSubscribers::class)("email\n" . self::ADDRESS . "\n", false, '', 'admin-1');
        self::assertSame(['erased' => 1], $report['reasons']);
        $this->signup($client, $this->signupPayload(self::ADDRESS, now: $clock->now()->getTimestamp()));
        self::assertSame(1, $this->mails());
        self::assertTrue($erasures->has($addressHash));
        self::assertSame(410, $this->confirm($client, str_repeat('A', 22)));
        self::assertTrue($erasures->has($addressHash));
        self::assertSame(204, $this->confirm($client, $this->confirmationToken(self::ADDRESS)));
        self::assertFalse($erasures->has($addressHash));
        self::assertTrue($erasures->has($otherHash));
    }

    public function testTheOperatorCannotAddAnUnsubscribedAddressAgain(): void
    {
        $client = $this->signupClient();
        $clock = $this->controlledClock();
        $this->withdraw($client, $clock);

        try {
            self::getContainer()->get(ManageSubscribers::class)->add(['email' => self::ADDRESS], 'admin-1');
            self::fail('The operator cannot restart consent for an unsubscribed person.');
        } catch (Rejected $rejected) {
            self::assertSame([['field' => 'email', 'code' => 'known']], $rejected->violations);
        }
        self::assertSame([1, 'unsubscribed'], [$this->mails(), $this->subscribers()[0]['status']]);
    }

    /**
     * @param list<string> $lists
     *
     * @return array{string, string} the subscriber id and the original, spent token
     */
    private function withdraw(Client $client, MutableClock $clock, array $lists = []): array
    {
        $this->signup($client, $this->signupPayload(self::ADDRESS, ['lists' => $lists], $clock->now()->getTimestamp(), name: 'Owner Name'));
        self::assertResponseStatusCodeSame(202);
        $token = $this->confirmationToken(self::ADDRESS);
        self::assertSame(204, $this->confirm($client, $token));
        $id = (string) self::db()->fetchOne('SELECT id FROM newsletter_subscriber WHERE email = ?', [self::ADDRESS]);
        $clock->advance(60);
        self::getContainer()->get(UnsubscribeSubscriber::class)(self::getContainer()->get(NewsletterTokens::class)->unsubscribeToken($id));

        return [$id, $token];
    }

    private function confirm(Client $client, string $token): int
    {
        return $client->request('POST', '/api/newsletter/confirm', ['headers' => ['Content-Type' => 'application/json'], 'json' => ['token' => $token]])->getStatusCode();
    }
}
