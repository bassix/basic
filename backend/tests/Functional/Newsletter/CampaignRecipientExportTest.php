<?php

declare(strict_types=1);

namespace App\Tests\Functional\Newsletter;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Identity\Application\PermissionCatalog;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Infrastructure\ModulePermissionCatalog;
use App\Core\Mail\Application\MailInternalRecipients;
use App\Core\Newsletter\Application\CampaignRecipientExport;
use App\Core\Newsletter\Domain\CampaignRecipient;
use App\Core\Shared\Application\ModuleGate;
use App\Tests\Support\CampaignRecipientFixtures;
use App\Tests\Support\FixedMailRecipients;
use App\Tests\Support\StaffAccounts;
use Doctrine\ORM\EntityManagerInterface;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\DataProvider;

final class CampaignRecipientExportTest extends ApiTestCase
{
    use StaffAccounts;
    use CampaignRecipientFixtures;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    /** @return iterable<string,array{string}> */
    public static function doors(): iterable
    {
        yield 'campaign' => ['campaign'];

        yield 'outbox' => ['outbox'];
    }

    public function testOversizedPagesClampToTheSameRecipientsAndCsvAtBothDoors(): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost']);
        $client->disableReboot();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $campaign = $this->recipientCampaign($em, new \DateTimeImmutable('2026-11-01T12:00:00Z'), 240);
        $em->flush();
        self::signInAs($client, self::staff('paging-actor@example.org', profiles: [Profile::Admin]));
        $pages = $csv = [];

        foreach (['/api/admin/newsletter/campaigns/', '/api/admin/outbox/'] as $base) {
            $path = $base . $campaign->id . '/recipients';
            $last = $client->request('GET', $path . '?limit=50&page=5', ['headers' => ['Accept' => 'application/json']])->toArray();
            $oversized = $client->request('GET', $path . '?limit=50&page=100000', ['headers' => ['Accept' => 'application/json']])->toArray();
            self::assertSame($last, $oversized);
            self::assertSame([240, 5, 5], [$oversized['total'], $oversized['page'], $oversized['pages']]);
            self::assertCount(40, $oversized['items']);
            // Outbox adds a legacy display field; every shared recipient field must match.
            $oversized['items'] = array_map(static function (array $row): array {
                unset($row['recipientRole']);

                if (!isset($row['address'])) {
                    unset($row['name']);
                }

                return $row;
            }, $oversized['items']);
            $pages[] = $oversized;
            $lastCsv = $client->request('GET', $path . '/export.csv?limit=50&page=5')->getContent();
            $csv[] = $client->request('GET', $path . '/export.csv?limit=50&page=100000')->getContent();
            self::assertSame($lastCsv, array_last($csv));
            self::assertStringContainsString('user220@example.org', $lastCsv);
            self::assertStringNotContainsString('user199@example.org', $lastCsv);
        }
        self::assertSame($pages[0], $pages[1]);
        self::assertSame($csv[0], $csv[1]);
    }

    #[DataProvider('doors')]
    public function testCurrentPagePrivacyCsvAndJournalWithoutSendingMutation(string $door): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost']);
        $client->disableReboot();
        $c = self::getContainer();
        $em = $c->get(EntityManagerInterface::class);
        $campaign = $this->recipientCampaign($em, new \DateTimeImmutable('2026-11-01T12:00:00Z'), 240);
        $em->flush();
        $c->set(MailInternalRecipients::class, new FixedMailRecipients(['user0@example.org', 'user235@example.org']));
        $names = ['user0@example.org' => 'Internal Name Canary', 'user1@example.org' => 'Erased Name Canary',
            '=formula@example.org'    => '=Formula Name', 'user3@example.org' => '+Plus Name', 'user4@example.org' => '-Minus Name',
            'user5@example.org'       => '@At Name', 'user50@example.org' => 'Zoë, "Example" می‌نا'];
        self::db()->update('newsletter_campaign', ['name' => "=Édition\r\ncanary"], ['id' => $campaign->id]);
        self::db()->executeStatement("UPDATE newsletter_subscriber SET email = '=formula@example.org' WHERE email = 'user2@example.org'");

        foreach ($names as $address => $name) {
            self::db()->update('newsletter_subscriber', ['name' => $name], ['email' => $address]);
        }
        self::db()->executeStatement("UPDATE newsletter_subscriber SET status = 'unsubscribed' WHERE email = 'user3@example.org'");
        self::db()->executeStatement("UPDATE newsletter_subscriber SET status = 'bounced' WHERE email = 'user4@example.org'");
        $ref = CampaignRecipient::refOf($campaign->id, '01900000-0000-7000-0240-000000000220');
        $intent = self::db()->fetchOne('SELECT id FROM mail_intent WHERE record_id = ?', [$ref]);
        self::db()->insert('mail_event', ['id' => \Symfony\Component\Uid\Uuid::v7()->toRfc4122(), 'intent_id' => $intent, 'dimension' => 'delivery', 'state' => 'bounced', 'at' => '2026-11-02 12:00:00']);
        self::db()->executeStatement('UPDATE mail_intent SET failure_reason = ? WHERE record_id = ?', ["provider-canary\r\nprivate@example.invalid", CampaignRecipient::refOf($campaign->id, '01900000-0000-7000-0240-000000000003')]);
        // A selected recipient without a sending record must keep the API null as an empty CSV cell.
        self::db()->delete('mail_intent', ['record_id' => CampaignRecipient::refOf($campaign->id, '01900000-0000-7000-0240-000000000232')]);
        $em->clear();
        $base = 'outbox' === $door ? '/api/admin/outbox/' : '/api/admin/newsletter/campaigns/';
        $path = $base . $campaign->id . '/recipients/export.csv';
        $required = ['newsletter.export', 'newsletter.subscribers.read', ...('outbox' === $door ? ['mail.outbox.read', 'mail.outbox.manage'] : ['newsletter.campaigns.send'])];
        $actions = [];
        $catalog = self::createStub(PermissionCatalog::class);
        $catalog->method('actionsFor')->willReturnCallback(static function () use (&$actions): array { return $actions; });
        $c->set(PermissionCatalog::class, new ModulePermissionCatalog($catalog, $c->get(ModuleGate::class)));
        $logs = $c->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $logs);
        $snapshot = static fn (): array => array_map(static fn (string $table): array => self::db()->fetchAllAssociative('SELECT * FROM ' . $table . ' ORDER BY id'), ['newsletter_subscriber', 'newsletter_campaign', 'newsletter_campaign_recipient', 'mail_intent', 'messenger_messages']);
        $before = $snapshot();
        self::assertSame(401, $client->request('GET', $path)->getStatusCode());
        $actor = self::staff('export-actor@example.org', profiles: [Profile::Contact]);
        self::signInAs($client, $actor);

        foreach ($required as $missing) {
            $actions = ['admin.access', ...array_diff($required, [$missing])];
            $response = $client->request('GET', $path . '?entry=outbox&q=private-canary');
            self::assertSame(403, $response->getStatusCode());
            self::assertSame(['type' => 'about:blank', 'title' => 'Forbidden', 'status' => 403, 'detail' => 'Access to this resource is not allowed.'], $response->toArray(false));
            self::assertStringContainsString('no-store', $response->getHeaders(false)['cache-control'][0]);
        }
        self::assertSame([], $this->exportJournal($logs));
        $actions = ['admin.access', ...$required];

        foreach (['limit=51', 'limit=0', 'page=0', 'q[]=bad', 'q=%0D%0A', 'sending=sent', 'report=delivered'] as $invalid) {
            self::assertSame(422, $client->request('GET', $path . '?' . $invalid)->getStatusCode());
        }
        self::assertSame([], $this->exportJournal($logs));

        foreach ([
            ['limit=5', 3, ["'=formula@example.org", 'user3@example.org', 'user4@example.org']],
            ['limit=10', 8, null],
            ['limit=50&page=2&sending=failed&report=none&q=example.org', 20, null],
            ['limit=50&page=2', 50, null],
            ['limit=50&page=5', 34, null],
            ['limit=1&q=user220@&sending=accepted&report=bounced', 1, ['user220@example.org']],
            ['limit=1&q=user221@&sending=accepted&report=none', 1, ['user221@example.org']],
            ['limit=1&q=user232@', 1, ['user232@example.org']],
            ['limit=1&q=orphan-canary', 0, []],
            ['limit=1&page=2', 0, []],
        ] as [$query, $count, $addresses]) {
            $logs->clear();
            $response = $client->request('GET', $path . '?' . $query);
            self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
            self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
            self::assertSame(['text/csv; charset=UTF-8'], $response->getHeaders()['content-type']);
            self::assertSame(['attachment; filename="campaign-recipients.csv"'], $response->getHeaders()['content-disposition']);
            $body = $response->getContent();
            self::assertTrue(mb_check_encoding($body, 'UTF-8'));
            self::assertDoesNotMatchRegularExpression('/(?<!\r)\n/', $body);
            $cells = array_map(static fn (string $line): array => str_getcsv($line, ',', '"', ''), explode("\r\n", rtrim($body, "\r\n")));
            self::assertSame(CampaignRecipientExport::HEADER, array_shift($cells));
            self::assertCount($count, $cells);

            if (null !== $addresses) {
                self::assertSame($addresses, array_column($cells, 0));
            }

            foreach ($cells as $row) {
                $name = $names[ltrim((string) $row[0], "'")] ?? null;
                self::assertSame(null === $name ? '' : (str_contains('=+-@', $name[0]) ? "'" . $name : $name), $row[1]);
                self::assertSame("'=Édition canary", $row[7]);
                self::assertNotContains($row[3], ['smtp_unavailable', 'provider-canary']);
            }

            if (str_contains($query, 'report=none&q=')) {
                self::assertSame('user152@example.org', $cells[0][0]);
                self::assertSame('user209@example.org', $cells[19][0]);
            }

            if (str_contains($query, 'user220')) {
                self::assertSame(['accepted', '', '2026-11-01T12:00:00+00:00', 'bounced', '2026-11-02T12:00:00+00:00'], \array_slice($cells[0], 2, 5));
            }

            if (str_contains($query, 'user221')) {
                self::assertSame('', $cells[0][5]);
            }

            if (str_contains($query, 'user232')) {
                self::assertSame(['', '', '', '', ''], \array_slice($cells[0], 2, 5));
            }

            foreach (['Internal Name Canary', 'Erased Name Canary', 'user0@', 'user1@', 'user235@', 'orphan-canary', 'erased-canary', 'payload-canary', 'provider-canary', 'private@example.invalid'] as $canary) {
                self::assertStringNotContainsString($canary, $body);
            }
            $journal = $this->exportJournal($logs);
            self::assertCount(1, $journal);
            self::assertSame($count, $journal[0]->context['rows']);
            self::assertSame($door, $journal[0]->context['door']);
            self::assertSame($campaign->id, $journal[0]->context['campaign']);
            self::assertSame($actor, $journal[0]->context['actor']);
            self::assertStringNotContainsString('example.org', json_encode($journal[0]->context['filter'], \JSON_THROW_ON_ERROR));

            foreach ($names as $name) {
                self::assertStringNotContainsString($name, json_encode($journal[0]->context, \JSON_THROW_ON_ERROR|\JSON_UNESCAPED_UNICODE));
            }
        }
        self::assertSame($before, $snapshot());
        $c->get(ModuleGate::class)->change('newsletter', false, 'test');

        // Exercise the real module filter around custom grants, including the erase exception.
        foreach ([false, true] as $erase) {
            $actions = ['admin.access', ...$required, ...($erase ? ['newsletter.erase'] : [])];
            $logs->clear();
            $response = $client->request('GET', $path . '?q=user232@');
            $allowed = 'outbox' === $door && $erase;
            self::assertSame('campaign' === $door ? 404 : ($allowed ? 200 : 403), $response->getStatusCode());
            self::assertStringContainsString('no-store', $response->getHeaders(false)['cache-control'][0]);
            self::assertCount($allowed ? 1 : 0, $this->exportJournal($logs));

            if ($allowed) {
                self::assertStringContainsString('user232@example.org', $response->getContent());
            } else {
                self::assertStringNotContainsString('user232@example.org', $response->getContent(false));
            }
        }
    }

    /**
     * @return list<\Monolog\LogRecord>
     *
     * @phpstan-impure The handler changes on every HTTP request.
     */
    private function exportJournal(TestHandler $logs): array
    {
        return array_values(array_filter($logs->getRecords(), static fn (\Monolog\LogRecord $record): bool => 'newsletter_recipient_export' === ($record->context['event'] ?? null)));
    }

}
