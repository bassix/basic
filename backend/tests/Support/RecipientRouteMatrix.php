<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Identity\Application\PermissionCatalog;
use App\Core\Identity\Domain\Profile;
use App\Core\Mail\Application\MailInternalRecipients;
use App\Core\Shared\Application\ModuleGate;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Uid\Uuid;

/** Each independent door uses the same volume and custom action sets, not an administrator shortcut. */
trait RecipientRouteMatrix
{
    use CampaignRecipientFixtures;

    private function recipientRouteMatrix(string $door): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        $c = self::getContainer();
        $em = $c->get(EntityManagerInterface::class);
        $campaign = $this->recipientCampaign($em, new \DateTimeImmutable('2026-11-01T12:00:00Z'), 240);
        $em->flush();

        foreach ([0, 1, 2, 235] as $number) {
            self::db()->update('newsletter_subscriber', ['name' => 'Private Name Canary ' . $number], ['email' => 'user' . $number . '@example.org']);
        }
        self::db()->executeStatement("UPDATE mail_intent SET failure_reason = 'provider-canary user201@example.org' WHERE record_id = ?", [\App\Core\Newsletter\Domain\CampaignRecipient::refOf($campaign->id, '01900000-0000-7000-0240-000000000201')]);
        self::db()->executeStatement("UPDATE mail_intent SET failure_reason = 'provider_canary' WHERE record_id = ?", [\App\Core\Newsletter\Domain\CampaignRecipient::refOf($campaign->id, '01900000-0000-7000-0240-000000000202')]);
        $c->set(MailInternalRecipients::class, new FixedMailRecipients(['user0@example.org', 'UsEr235@Example.Org']));
        $catalog = self::createStub(PermissionCatalog::class);
        $actions = [];
        $catalog->method('actionsFor')->willReturnCallback(static function () use (&$actions): array { return $actions; });
        $c->set(PermissionCatalog::class, $catalog);
        $base = 'outbox' === $door ? '/api/admin/outbox/' : '/api/admin/newsletter/campaigns/';
        $path = $base . $campaign->id . '/recipients';
        $snapshot = static fn (): array => array_map(static fn (string $table): array => self::db()->fetchAllAssociative('SELECT * FROM ' . $table . ' ORDER BY id'), ['mail_intent', 'messenger_messages', 'newsletter_campaign', 'newsletter_campaign_recipient']);
        $before = $snapshot();
        $anonymous = $client->request('GET', $path);
        self::assertSame(401, $anonymous->getStatusCode());
        self::assertStringContainsString('no-store', $anonymous->getHeaders(false)['cache-control'][0]);
        self::signInAs($client, self::staff('recipient-matrix@example.org', profiles: [Profile::Contact]));

        foreach ([[], ['mail.outbox.read'], ['mail.outbox.manage'], ['mail.outbox.read', 'newsletter.campaigns.send'], ['mail.outbox.manage', 'newsletter.campaigns.send'], ['mail.outbox.read', 'mail.outbox.manage'], ['mail.outbox.read', 'mail.outbox.manage', 'newsletter.subscribers.read'], ['newsletter.campaigns.send'], ['newsletter.campaigns.send', 'newsletter.subscribers.read'], ['mail.outbox.read', 'mail.outbox.manage', 'newsletter.campaigns.send', 'newsletter.subscribers.read']] as $grants) {
            $actions = ['admin.access', ...$grants];
            $send = \in_array('newsletter.campaigns.send', $grants, true);
            $subscriber = \in_array('newsletter.subscribers.read', $grants, true);
            $allowed = 'campaign' === $door ? $send : \in_array('mail.outbox.read', $grants, true) && \in_array('mail.outbox.manage', $grants, true);
            $response = $client->request('GET', $path . '?limit=20&entry=outbox&withAddress=1');
            self::assertStringContainsString('no-store', $response->getHeaders(false)['cache-control'][0]);

            if (!$allowed) {
                self::assertSame(403, $response->getStatusCode());
                self::assertSame(['type' => 'about:blank', 'title' => 'Forbidden', 'status' => 403, 'detail' => 'Access to this resource is not allowed.'], $response->toArray(false));
                self::assertSame($response->getContent(false), $client->request('GET', $base . Uuid::v7()->toRfc4122() . '/recipients?q=hidden')->getContent(false));

                continue;
            }
            self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
            $result = $response->toArray();
            self::assertSame([240, 12, $send], [$result['total'], $result['pages'], $result['retryAvailable']]);
            $address = 'outbox' === $door || $subscriber;
            self::assertSame($address, $result['canSearch']);
            self::assertSame($address ? 'user2@example.org' : null, $result['items'][2]['address'] ?? null);
            self::assertSame($address ? 'Private Name Canary 2' : null, $result['items'][2]['name'] ?? null);
            self::assertSame($subscriber, null !== ($result['items'][2]['subscriberId'] ?? null));

            foreach (\array_slice($result['items'], 0, 2) as $row) {
                self::assertArrayNotHasKey('address', $row);
                self::assertNull($row['name'] ?? null);
                self::assertNull($row['subscriberId'] ?? null);
            }

            foreach (['user0@', 'user1@', 'user235@', 'orphan-canary', 'user201@'] as $q) {
                $search = $client->request('GET', $path . '?q=' . rawurlencode($q));
                self::assertSame($address ? 200 : 422, $search->getStatusCode());
                self::assertSame($address ? ('user201@' === $q ? 1 : 0) : null, $search->toArray(false)['total'] ?? null);
                self::assertStringContainsString('no-store', $search->getHeaders(false)['cache-control'][0]);
            }
            $last = $client->request('GET', $path . '?sending=failed&limit=50&page=5')->toArray();
            self::assertSame([210, 10], [$last['total'], \count($last['items'])]);
            self::assertSame('other', $last['items'][1]['reason']);
            self::assertSame('other', $last['items'][2]['reason']);
            self::assertStringNotContainsString('provider-canary', json_encode($last, \JSON_THROW_ON_ERROR));
            self::assertStringNotContainsString('provider_canary', json_encode($last, \JSON_THROW_ON_ERROR));
            $orphans = $client->request('GET', $path . '?limit=20&page=12')->toArray();
            self::assertStringNotContainsString('canary', json_encode($orphans, \JSON_THROW_ON_ERROR));
            self::assertStringNotContainsString('user235', strtolower(json_encode($orphans, \JSON_THROW_ON_ERROR)));
            self::assertSame('internal', $orphans['items'][15]['identity'], 'Internal selections stay private without a newsletter intent.');
            self::assertNull($orphans['items'][15]['subscriberId'] ?? null);
            self::assertNull($orphans['items'][15]['name'] ?? null);
            self::assertSame($address ? 0 : null, $client->request('GET', $path . '?q=Private%20Name%20Canary')->toArray(false)['total'] ?? null, 'Search stays address-only.');

            foreach (\array_slice($orphans['items'], -4) as $row) {
                self::assertSame('anonymous', $row['identity']);
                self::assertArrayNotHasKey('address', $row);
                self::assertNull($row['subscriberId'] ?? null);
                self::assertNull($row['name'] ?? null);
            }
            $combined = $client->request('GET', $path . '?sending=failed&report=bounced&limit=50')->toArray();
            self::assertSame(70, $combined['total']);

            foreach (['limit=51', 'page=0', 'page=100001', 'q[]=x', 'q=%0A', 'sending=sent', 'report=other'] as $query) {
                $invalid = $client->request('GET', $path . '?' . $query);
                self::assertSame(422, $invalid->getStatusCode());
                self::assertStringContainsString('no-store', $invalid->getHeaders(false)['cache-control'][0]);
            }
            self::assertSame(404, $client->request('GET', $base . Uuid::v7()->toRfc4122() . '/recipients')->getStatusCode());
        }
        self::db()->update('newsletter_campaign', ['status' => 'draft'], ['id' => $campaign->id]);
        $em->clear();
        $draft = $client->request('GET', $path);
        self::assertSame('outbox' === $door ? 404 : 200, $draft->getStatusCode());

        if ('campaign' === $door) {
            self::assertFalse($draft->toArray()['retryAvailable']);
        }
        self::db()->update('newsletter_campaign', ['status' => 'sending'], ['id' => $campaign->id]);
        $em->clear();
        $c->get(ModuleGate::class)->change('newsletter', false, 'test');
        $module = $client->request('GET', $path);
        self::assertSame('outbox' === $door ? 200 : 404, $module->getStatusCode());
        self::assertStringContainsString('no-store', $module->getHeaders(false)['cache-control'][0]);

        if ('outbox' === $door) {
            self::assertFalse($module->toArray()['retryAvailable']);
            self::assertSame('user2@example.org', $module->toArray()['items'][2]['address']);
            self::assertNull($module->toArray()['items'][2]['subscriberId'] ?? null);
        }
        self::assertSame($before, $snapshot(), 'Reads and refusals never enqueue or change campaign/sending records.');
    }
}
