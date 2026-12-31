<?php

declare(strict_types=1);

namespace App\Tests\Functional\Newsletter;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Domain\Profile;
use App\Core\Newsletter\Application\BulkSubscriberLists;
use App\Core\Newsletter\Application\ListConsent;
use App\Core\Newsletter\Application\NewsletterErasures;
use App\Core\Newsletter\Application\NewsletterLists;
use App\Core\Newsletter\Application\NewsletterTokens;
use App\Core\Newsletter\Application\SubscriberDirectory;
use App\Core\Newsletter\Application\SubscriberFilter;
use App\Core\Newsletter\Application\Subscribers;
use App\Core\Newsletter\Domain\ConsentRecord;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Application\Transaction;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\LoggerInterface;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\HttpClient\ResponseInterface;

#[Group('critical')]
final class NewsletterBulkListsTest extends ApiTestCase
{
    use StaffAccounts;

    private const string PATH = '/api/admin/newsletter/subscribers/bulk-lists';
    private const string LIST = '018f0000-0000-7000-8000-0000000000a1';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testAuthorizationAndOriginRefusalsLeaveNoMembershipOrConsent(): void
    {
        [$client] = $this->setupClient();
        $id = $this->person();
        $body = ['action' => 'add', 'list' => self::LIST, 'ids' => [$id], 'consentConfirmed' => true];
        $all = ['action' => 'add', 'list' => self::LIST, 'allMatching' => true, 'filter' => ['status' => 'confirmed'], 'consentConfirmed' => true];

        foreach ([$body, $all] as $selection) {
            self::assertSame(401, $this->send($client, $selection)->getStatusCode());
        }

        foreach ([Profile::Editorial, Profile::Contact] as $profile) {
            self::signInAs($client, self::staff($profile->name . '@example.org', profiles: [$profile]));

            foreach (['add', 'remove'] as $action) {
                foreach ([$body, $all] as $selection) {
                    $response = $this->send($client, array_replace($selection, ['action' => $action]));
                    self::assertSame(403, $response->getStatusCode());
                    self::assertStringNotContainsString($id, $response->getContent(false));
                }
            }
        }
        self::signInAs($client, self::staff('admin@example.org'));

        foreach ([$body, $all] as $selection) {
            self::assertSame(403, $this->send($client, $selection, 'https://foreign.example')->getStatusCode());
        }
        self::getContainer()->get(ModuleStates::class)->save('newsletter', false);

        foreach ([$body, $all] as $selection) {
            self::assertSame(404, $this->send($client, $selection)->getStatusCode());
        }
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_list_member'));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_consent'));
    }

    public function testCustomerSelectionsCannotWriteAnUnfilteredList(): void
    {
        [$client] = $this->setupClient(true);
        $existing = $this->person();
        $this->person();
        self::db()->insert('newsletter_list_member', ['id' => Uuid::v7()->toRfc4122(), 'list_id' => self::LIST, 'subscriber_id' => $existing, 'created_at' => '2026-11-20 10:00:00']);
        $customer = ['customer' => Uuid::v7()->toRfc4122()];
        $member = ['member' => Uuid::v7()->toRfc4122()];

        foreach ([$customer, $member, $customer + $member] as $filter) {
            foreach (['add', 'remove'] as $action) {
                $body = ['action' => $action, 'list' => self::LIST, 'allMatching' => true, 'filter' => $filter, 'consentConfirmed' => 'add' === $action];
                self::assertSame(422, $this->send($client, $body)->getStatusCode());
                self::assertSame([$existing], self::db()->fetchFirstColumn('SELECT subscriber_id FROM newsletter_list_member'));
                self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_consent'));
            }
        }
    }

    public function testAssignmentsSkipIneligiblePeopleRecordTheActorAndAreIdempotent(): void
    {
        [$client, $admin] = $this->setupClient(true);
        $confirmed = $this->person();
        $pending = $this->person('pending');
        $unsubscribed = $this->person('unsubscribed');
        $blocked = $this->person('blocked');
        $bounced = $this->person('bounced');
        $erased = $this->person();
        self::db()->insert('newsletter_erasure', ['address_hash' => self::getContainer()->get(NewsletterTokens::class)->addressHash($erased . '@example.org'), 'erased_at' => '2026-11-20 10:00:00']);
        $missing = Uuid::v7()->toRfc4122();
        $body = ['action' => 'add', 'list' => self::LIST, 'ids' => [$confirmed, $confirmed, $pending, $unsubscribed, $blocked, $bounced, $erased, $missing], 'consentConfirmed' => true];

        $response = $this->send($client, $body);
        $this->assertBulkCounts(['changed' => 1, 'skipped' => 6, 'unchanged' => 0], $response->toArray());
        self::assertSame([null, null], array_column(array_slice($response->toArray()['rows'], -2), 'id'));
        self::assertStringNotContainsString($erased, $response->getContent());
        self::assertStringNotContainsString($missing, $response->getContent());
        self::assertStringNotContainsString('@', $response->getContent());
        self::assertStringContainsString('no-store', $response->getHeaders(false)['cache-control'][0]);
        self::assertSame([$confirmed], self::db()->fetchFirstColumn('SELECT subscriber_id FROM newsletter_list_member'));
        $record = self::db()->fetchAssociative('SELECT * FROM newsletter_consent WHERE subscriber_id = ?', [$confirmed]);
        self::assertIsArray($record);
        self::assertSame(['list_joined', 'admin'], [$record['event'], $record['source']]);
        self::assertStringStartsWith('list:bulk; assigned by ' . $admin . ' on ', $record['evidence']);
        self::assertSame(new \DateTimeImmutable($record['occurred_at'])->getTimestamp(), new \DateTimeImmutable(explode(' on ', $record['evidence'])[1])->getTimestamp());
        $this->assertBulkCounts(['changed' => 0, 'skipped' => 6, 'unchanged' => 1], $this->send($client, $body)->toArray());
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_consent'));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
        self::assertSame('pending', self::db()->fetchOne('SELECT status FROM newsletter_subscriber WHERE id = ?', [$pending]));
    }

    public function testRemovalKeepsOtherListsAndOnlyAppendsOneHistoryEntry(): void
    {
        [$client] = $this->setupClient(true);
        $id = $this->person();
        $other = Uuid::v7()->toRfc4122();
        self::db()->insert('newsletter_list', ['id' => $other, 'list_key' => 'other', 'names' => '{"en":"Other"}', 'is_public' => 0, 'created_at' => '2026-11-20 10:00:00']);

        foreach ([self::LIST, $other] as $list) {
            self::db()->insert('newsletter_list_member', ['id' => Uuid::v7()->toRfc4122(), 'list_id' => $list, 'subscriber_id' => $id, 'created_at' => '2026-11-20 10:00:00']);
        }
        $body = ['action' => 'remove', 'list' => self::LIST, 'ids' => [$id]];
        $this->assertBulkCounts(['changed' => 1, 'skipped' => 0, 'unchanged' => 0], $this->send($client, $body)->toArray());
        $this->assertBulkCounts(['changed' => 0, 'skipped' => 0, 'unchanged' => 1], $this->send($client, $body)->toArray());
        self::assertSame([$other], self::db()->fetchFirstColumn('SELECT list_id FROM newsletter_list_member'));
        self::assertSame(['list_left'], self::db()->fetchFirstColumn('SELECT event FROM newsletter_consent'));
    }

    public function testConfirmationRecognizesBulkAssignmentAndRemovalEvidence(): void
    {
        [$client] = $this->setupClient(true);
        $id = $this->person();
        $body = ['action' => 'add', 'list' => self::LIST, 'ids' => [$id], 'consentConfirmed' => true];
        $this->assertBulkCounts(['changed' => 1, 'skipped' => 0, 'unchanged' => 0], $this->send($client, $body)->toArray());
        $container = self::getContainer();
        $subscriber = $container->get(Subscribers::class)->byId($id) ?? throw new \LogicException('Seeded subscriber missing.');
        $consent = $container->get(ListConsent::class);
        $now = $container->get(Clock::class)->now();
        $consent->confirmed($subscriber, ConsentRecord::SOURCE_FORM, $now);
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_consent WHERE subscriber_id = ?', [$id]), 'An active bulk assignment gets no duplicate consent.');

        $this->assertBulkCounts(['changed' => 1, 'skipped' => 0, 'unchanged' => 0], $this->send($client, array_replace($body, ['action' => 'remove']))->toArray());
        $container = self::getContainer();
        $container->get(NewsletterLists::class)->replace($id, [self::LIST], $now);
        $subscriber = $container->get(Subscribers::class)->byId($id) ?? throw new \LogicException('Seeded subscriber missing.');
        $container->get(ListConsent::class)->confirmed($subscriber, ConsentRecord::SOURCE_FORM, $now);
        self::assertSame([
            ['admin', 'list_joined'], ['admin', 'list_left'], ['form', 'list_joined'],
        ], self::db()->fetchAllNumeric('SELECT source, event FROM newsletter_consent WHERE subscriber_id = ? ORDER BY id', [$id]));
        self::assertSame('list:bulk', self::db()->fetchOne("SELECT evidence FROM newsletter_consent WHERE subscriber_id = ? AND source = 'form'", [$id]), 'A bulk removal permits fresh list consent at confirmation.');
    }

    public function testValidationAndBothCapsRefuseBeforeWriting(): void
    {
        [$client] = $this->setupClient(true);
        $ids = [];

        for ($i = 0; $i <= BulkSubscriberLists::CAP; ++$i) {
            $ids[] = $this->person();
        }
        $base = ['action' => 'add', 'list' => self::LIST, 'ids' => [$ids[0]], 'consentConfirmed' => true];

        foreach ([
            ['consentConfirmed' => false], ['consentConfirmed' => 'true'], ['action' => 'confirm'], ['list' => Uuid::v7()->toRfc4122()],
            ['ids' => []], ['ids'                              => ['bad-id']], ['ids' => $ids], ['allMatching' => true],
        ] as $override) {
            self::assertContains($this->send($client, array_replace($base, $override))->getStatusCode(), [400, 422]);
        }

        foreach (['invalid' => [$ids[0]], 'too_many_rows' => $ids] as $code => $members) {
            $response = $this->send($client, ['action' => 'remove', 'list' => self::LIST, 'ids' => (object) $members]);
            self::assertSame(422, $response->getStatusCode());
            self::assertSame('validation', $response->toArray(false)['code']);
            self::assertSame(['field' => 'ids', 'code' => $code], $response->toArray(false)['violations'][0]);
        }
        $all = ['action' => 'add', 'list' => self::LIST, 'allMatching' => true, 'consentConfirmed' => true];
        $response = $this->send($client, $all);
        self::assertSame(422, $response->getStatusCode());
        self::assertSame('too_many_rows', $response->toArray(false)['violations'][0]['code']);
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_list_member'));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_consent'));
        self::assertSame(422, $this->send($client, $all + ['filter' => ['status' => 'invalid']])->getStatusCode());

        foreach (['page', 'size', 'limit', 'view', 'unrelated'] as $field) {
            self::assertSame(422, $this->send($client, $all + ['filter' => [$field => 2]])->getStatusCode());
            self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_list_member'));
            self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_consent'));
        }
        self::assertSame(BulkSubscriberLists::CAP, $this->send($client, array_replace($base, ['ids' => array_slice($ids, 0, BulkSubscriberLists::CAP)]))->toArray()['changed']);
        self::assertSame(BulkSubscriberLists::CAP, $this->send($client, array_replace($all, ['action' => 'remove', 'filter' => ['list' => self::LIST]]))->toArray()['changed']);
    }

    public function testAllMatchingUsesTheFilterAcrossPagesAndSnapshotsBeforeRemoval(): void
    {
        [$client] = $this->setupClient(true);
        $this->person(locale: 'de');

        for ($i = 0; $i < 30; ++$i) {
            $this->person();
        }
        $all = ['action' => 'add', 'list' => self::LIST, 'allMatching' => true, 'filter' => ['locale' => 'en', 'search' => '@example.org', 'from' => '2026-11-01', 'to' => '2026-11-20'], 'consentConfirmed' => true];
        $this->assertBulkCounts(['changed' => 30, 'skipped' => 0, 'unchanged' => 0], $this->send($client, $all)->toArray());
        $all['action'] = 'remove';
        $all['filter']['list'] = self::LIST;
        $this->assertBulkCounts(['changed' => 30, 'skipped' => 0, 'unchanged' => 0], $this->send($client, $all)->toArray());
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_list_member'));
        self::assertSame(60, (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_consent'));
    }

    public function testMixedEvidenceRetainsEarlierCommitsAndNeverExposesPrivateIdentity(): void
    {
        [$client] = $this->setupClient(true);
        $client->disableReboot();
        $changed = $this->person();
        $sentinel = $this->person();
        $unchanged = $this->person();
        $pending = $this->person('pending');
        $failed = $this->person();
        self::db()->insert('newsletter_list_member', ['id' => Uuid::v7()->toRfc4122(), 'list_id' => self::LIST, 'subscriber_id' => $unchanged, 'created_at' => '2026-11-20 10:00:00']);
        $real = self::getContainer()->get(Transaction::class);
        $transaction = self::createStub(Transaction::class);
        $calls = 0;
        $transaction->method('runWriting')->willReturnCallback(static function (callable $work) use ($real, &$calls): mixed {
            if (4 === ++$calls) {
                throw new \RuntimeException('private-failure-canary@example.invalid');
            }

            return $real->runWriting($work);
        });
        $container = self::getContainer();
        $logger = self::createMock(LoggerInterface::class);
        $logger->expects(self::once())->method('error')->with('Newsletter bulk membership row failed.', ['event' => 'newsletter_bulk_membership_failed', 'subscriber' => $failed]);
        $bulk = new BulkSubscriberLists(
            $container->get(SubscriberDirectory::class),
            $container->get(Subscribers::class),
            $container->get(NewsletterLists::class),
            $container->get(NewsletterErasures::class),
            $container->get(NewsletterTokens::class),
            $container->get(ListConsent::class),
            $container->get(Clock::class),
            $transaction,
            $container->get('app.limiter_lock_factory'),
            $logger,
        );
        $result = $bulk(['action' => 'add', 'list' => self::LIST, 'ids' => [$changed, $unchanged, $pending, $failed, $sentinel], 'consentConfirmed' => true], new SubscriberFilter(), 'admin');
        $this->assertBulkCounts(['changed' => 1, 'skipped' => 2, 'unchanged' => 1, 'failed' => 1], $result);
        self::assertSame(4, $calls);
        self::assertSame([
            ['id' => $changed, 'outcome' => 'changed', 'reason' => 'changed'],
            ['id' => $unchanged, 'outcome' => 'unchanged', 'reason' => 'unchanged'],
            ['id' => $pending, 'outcome' => 'skipped', 'reason' => 'ineligible'],
            ['id' => $failed, 'outcome' => 'failed', 'reason' => 'failed'],
            ['id' => null, 'outcome' => 'skipped', 'reason' => 'unattempted'],
        ], $result['rows']);
        self::assertEqualsCanonicalizing([$changed, $unchanged], self::db()->fetchFirstColumn('SELECT subscriber_id FROM newsletter_list_member'));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_list_member WHERE subscriber_id = ?', [$sentinel]));
        self::assertSame([$changed], self::db()->fetchFirstColumn('SELECT subscriber_id FROM newsletter_consent'));
        self::assertStringNotContainsString('@', json_encode($result, \JSON_THROW_ON_ERROR));
    }

    /**
     * @param array<string, int>   $expected
     * @param array<string, mixed> $result
     */
    private function assertBulkCounts(array $expected, array $result): void
    {
        $rows = $result['rows'];
        self::assertIsArray($rows);
        unset($result['rows']);
        self::assertSame($expected + ['failed' => 0], $result);
        self::assertLessThanOrEqual(BulkSubscriberLists::CAP, \count($rows));
        self::assertSame(array_sum($expected), \count($rows));

        foreach ($result as $outcome => $count) {
            self::assertSame($count, \count(array_filter($rows, static fn (mixed $row): bool => \is_array($row) && $row['outcome'] === $outcome)));
        }

        foreach ($rows as $row) {
            self::assertIsArray($row);
            self::assertSame(['id', 'outcome', 'reason'], array_keys($row));
            self::assertContains($row['reason'], ['changed', 'unchanged', 'ineligible', 'unavailable', 'failed', 'unattempted']);
        }
    }

    /** @return array{Client, string} */
    private function setupClient(bool $signIn = false): array
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::db()->insert('newsletter_list', ['id' => self::LIST, 'list_key' => 'bulk', 'names' => '{"en":"Bulk"}', 'is_public' => 0, 'created_at' => '2026-11-20 10:00:00']);
        $id = '';

        if ($signIn) {
            $id = self::staff('bulk-admin@example.org');
            self::signInAs($client, $id);
        }

        return [$client, $id];
    }

    private function person(string $status = 'confirmed', string $locale = 'en'): string
    {
        $id = Uuid::v7()->toRfc4122();
        self::db()->insert('newsletter_subscriber', ['id' => $id, 'email' => $id . '@example.org', 'locale' => $locale, 'text_version' => 'v', 'status' => $status, 'mails_sent' => 0, 'created_at' => '2026-11-01 10:00:00']);

        return $id;
    }

    /** @param array<string, mixed> $body */
    private function send(Client $client, array $body, string $origin = 'http://localhost'): ResponseInterface
    {
        return $client->request('POST', self::PATH, ['headers' => ['Origin' => $origin, 'Content-Type' => 'application/json'], 'json' => $body]);
    }
}
