<?php

declare(strict_types=1);

namespace App\Tests\Unit\Fixtures;

use App\Core\Blog\Domain\BlogContent;
use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\PostTranslation;
use App\Core\Fixtures\DemoSet;
use App\Core\Fixtures\QaVolumePlan;
use App\Core\Mail\Domain\MailDeliveryReport;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Media\Domain\MediaFolder;
use App\Core\Newsletter\Domain\CampaignRecipient;
use App\Core\Newsletter\Domain\ConsentRecord;
use App\Core\Newsletter\Domain\NewsletterList;
use App\Core\Newsletter\Domain\Subscriber;
use App\Core\Site\Domain\ManagedPage;
use App\Core\Site\Domain\NavigationEntry;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Uid\Uuid;

#[Group('critical')]
final class QaVolumePlanTest extends TestCase
{
    public function testRepeatabilityManifestAndRelationships(): void
    {
        $plan = new QaVolumePlan(new \DateTimeImmutable('2026-11-24T00:00:00.123456Z'));
        $rows = $plan->inventories();
        $recovered = new QaVolumePlan(new \DateTimeImmutable($plan->anchor->format('Y-m-d\TH:i:s.uP')));
        self::assertEquals($rows, $recovered->inventories());
        self::assertSame(1, QaVolumePlan::VERSION);
        self::assertSame(['suppression' => 230, 'customer' => 2000, 'contact' => 120, 'subscriber' => 300, 'consent' => 300, 'list' => 4, 'membership' => 660, 'segment' => 3, 'campaign' => 3, 'recipient' => 720, 'intent' => 840, 'event' => 897, 'report' => 57, 'folder' => 4, 'asset' => 150, 'group' => 2, 'content' => 80, 'translation' => 560, 'placement' => 80, 'navigation' => 80], array_map(count(...), $rows));
        $all = array_merge(...array_values($rows));
        $ids = array_column($all, 'id');
        self::assertCount(\count($all), array_unique($ids));
        self::assertCount(\count($all), array_unique(array_column($all, 'key')));

        foreach ($rows as $kind => $entries) {
            foreach ($entries as $row) {
                self::assertTrue(Uuid::isValid($row['id']));
                self::assertSame('5', $row['id'][14]);
                self::assertStringStartsWith(QaVolumePlan::OWNER . ':' . $kind . ':', $row['key']);

                foreach ($row['links'] as $target => $id) {
                    self::assertContains($id, array_column($rows[$target], 'id'), $row['key']);
                }

                if (isset($row['data']['address'])) {
                    self::assertMatchesRegularExpression('/^qa-volume-v1-[a-z]+-[0-9]+@example\.invalid$/D', $row['data']['address']);
                    self::assertNotFalse(filter_var($row['data']['address'], \FILTER_VALIDATE_EMAIL));
                }
            }
        }
        self::assertCount(660, array_unique(array_map(static fn (array $row): string => implode(':', $row['links']), $rows['membership'])));
        self::assertSame(['active' => 225, 'lifted' => 5], array_count_values(array_column(array_column($rows['suppression'], 'data'), 'status')));
        self::assertSame(['confirmed' => 240, 'pending' => 15, 'unsubscribed' => 15, 'bounced' => 15, 'blocked' => 15], array_count_values(array_column(array_column($rows['subscriber'], 'data'), 'status')));
        self::assertSame([300, 240, 60, 60], array_values(array_count_values(array_column(array_column($rows['membership'], 'links'), 'list'))));
        self::assertSame([110, 40], array_values(array_count_values(array_column(array_column($rows['asset'], 'links'), 'folder'))));
        self::assertNotContains($plan->uuid('folder', 'empty'), array_column(array_column($rows['asset'], 'links'), 'folder'));
        self::assertSame(['private'], array_values(array_unique(array_column(array_column($rows['list'], 'data'), 'visibility'))));

        foreach ($rows['list'] as $index => $row) {
            $list = new NewsletterList($row['id'], $row['data']['listKey'], $plan->labels('list', $index + 1), false, $row['at']);
            self::assertMatchesRegularExpression('/^[a-z0-9][a-z0-9-]{0,39}$/D', $list->key());
            self::assertFalse($list->isPublic());
        }
    }

    public function testCampaignArithmeticAndTerminalDomainIntents(): void
    {
        $rows = new QaVolumePlan(new \DateTimeImmutable('2026-11-24T12:00:00Z'))->inventories();
        $intents = array_column($rows['intent'], null, 'id');
        $subscribers = array_column($rows['subscriber'], null, 'id');

        foreach ($rows['campaign'] as $index => $campaign) {
            $recipients = array_values(array_filter($rows['recipient'], static fn (array $row): bool => $row['links']['campaign'] === $campaign['id']));
            self::assertCount(240, $recipients);
            self::assertCount(240, array_unique(array_column(array_column($recipients, 'links'), 'subscriber')));
            $outcomes = array_fill_keys(['accepted', 'failed', 'bounced', 'delayed'], 0);

            foreach ($recipients as $row) {
                $ref = CampaignRecipient::refOf($campaign['id'], $row['id']);
                self::assertSame($ref, $row['data']['ref']);
                self::assertSame(36, \strlen($ref));
                $matches = array_values(array_filter($intents, static fn (array $intent): bool => ($intent['links']['recipient'] ?? null) === $row['id']));
                self::assertCount(1, $matches);
                self::assertSame($ref, $matches[0]['data']['recordId']);
                $subscriber = $subscribers[$row['links']['subscriber']];
                self::assertSame('confirmed', $subscriber['data']['status']);
                self::assertSame($subscriber['data']['address'], $matches[0]['data']['address']);
                ++$outcomes[$matches[0]['data']['outcome']];
            }
            self::assertSame([[180, 30, 20, 10], [169, 55, 1, 15], [19, 210, 1, 10]][$index], array_values($outcomes));
        }
        $historical = array_filter($rows['intent'], static fn (array $row): bool => isset($row['links']['recipient']));
        self::assertSame(['accepted' => 425, 'failed' => 295], array_count_values(array_column(array_column($historical, 'data'), 'status')));

        foreach ($rows['intent'] as $row) {
            $data = $row['data'];
            $intent = MailIntent::queue($data['occasion'], $data['recordId'], $data['role'], $data['address'], [], $row['at']);
            self::assertSame($row['id'], $intent->id);
            $intent->claim('qa-plan-test', $row['at'], 60);
            'failed' === $data['status'] ? $intent->failEvidence() : $intent->accept($row['at']);
            self::assertSame($data['status'], $intent->status()->value);
            self::assertContains($intent->payload(), [null, []]);
            self::assertNull($intent->snapshotPath());
            self::assertNull($intent->transportAccountId);
        }

        self::assertSame([MailDeliveryReport::HARD => 22, MailDeliveryReport::DELAYED => 35], array_count_values(array_column(array_column($rows['report'], 'data'), 'outcome')));
        $deliveryEvents = array_filter($rows['event'], static fn (array $row): bool => 'delivery' === $row['data']['phase']);
        self::assertSame(['bounced' => 22, 'delayed' => 35], array_count_values(array_column(array_column($deliveryEvents, 'data'), 'outcome')));

        foreach ($rows['report'] as $row) {
            self::assertSame('accepted', $intents[$row['links']['intent']]['data']['status']);
        }

        foreach ($rows['consent'] as $row) {
            self::assertSame(ConsentRecord::SOURCE_DEMO, $row['data']['source']);
        }
        self::assertCount(300, array_unique(array_column(array_column($rows['consent'], 'links'), 'subscriber')));
    }

    public function testSevenLanguageCopyAndActualContentConstructors(): void
    {
        $plan = new QaVolumePlan(new \DateTimeImmutable('2026-11-24T23:59:59Z'));

        foreach (['suppression', 'contact', 'subscriber', 'list', 'segment', 'campaign', 'mail', 'folder', 'asset', 'group', 'content'] as $kind) {
            $metadata = $plan->metadata($kind, 80);
            self::assertSame(BlogContent::LOCALES, array_keys($metadata));

            foreach ($metadata as $locale => $copy) {
                self::assertStringStartsWith('[QA] ', $copy['title']);
                self::assertStringEndsWith('080', $copy['title']);
                self::assertStringStartsWith('[QA] ', $copy['body']);
                self::assertStringStartsWith('[QA] ', $copy['alt']);
                self::assertStringStartsWith('[QA] ', $copy['caption']);
                BlogContent::text($copy['title'], 100);
                BlogContent::translation($locale, $copy['slug']);

                if ('en' !== $locale) {
                    self::assertNotSame($metadata['en']['title'], $copy['title']);
                    self::assertNotSame($metadata['en']['body'], $copy['body']);
                }
            }
        }
        $rows = $plan->inventories();

        foreach ($rows['content'] as $index => $row) {
            $number = $index + 1;
            $copy = $plan->metadata('content', $number);
            $post = new Post($row['id'], [], $row['data']['status'], kind: $row['data']['kind']);
            self::assertFalse($post->isPublic($plan->anchor));
            $slugs = array_map(static fn (array $text): array => ['slug' => $text['slug'], 'automatic' => false], $copy);
            $page = new ManagedPage($plan->uuid('placement', (string) $number), $plan->uuid('navigation', (string) $number), 'page', $plan->labels('content', $number), $slugs, $post->id);
            $entry = new NavigationEntry($page->ownerId, $page->labels, 'managed', $page->id, visible: false);
            self::assertFalse($entry->visible);

            foreach ($copy as $locale => $text) {
                $translation = new PostTranslation($plan->uuid('translation', $number . ':' . $locale), $post->id, $locale, $text['title'], $text['slug'], $text['body'], $text['body']);
                self::assertSame($post->id, $translation->postId);
            }
        }
        $folders = [];

        foreach ($rows['folder'] as $index => $row) {
            $folder = new MediaFolder($row['id'], $folders[$row['links']['folder'] ?? ''] ?? null, $plan->labels('folder', $index + 1)['en'], $row['at']);
            $folders[$folder->id] = $folder;
            self::assertStringStartsWith('[QA] ', $folder->name);
        }
    }

    public function testDatesAtMidnightAndHourlyBoundaries(): void
    {
        foreach (['2026-11-24T00:00:00Z', '2026-11-24T00:59:59Z', '2026-11-24T01:00:00Z', '2026-11-24T23:59:59Z'] as $time) {
            $plan = new QaVolumePlan(new \DateTimeImmutable($time));
            $rows = $plan->inventories();

            foreach (array_merge(...array_values($rows)) as $row) {
                self::assertGreaterThanOrEqual($plan->anchor->modify('-21 days'), $row['at']);
                self::assertLessThan($plan->anchor, $row['at']);
            }

            foreach ($rows['recipient'] as $row) {
                self::assertLessThan($plan->anchor->modify('-1 hour'), $row['at']);
            }

            foreach ($rows['subscriber'] as $row) {
                $subscriber = new Subscriber($row['id'], $row['data']['address'], $row['data']['locale'], $row['data']['textVersion'], $row['at']);
                self::assertNull($subscriber->confirmHash());

                if ('pending' === $row['data']['status']) {
                    self::assertGreaterThan($plan->anchor->modify('-' . Subscriber::PENDING_RETENTION . ' seconds'), $row['at']);
                }
            }
            $later = new QaVolumePlan($plan->anchor->modify('+1 day'));
            self::assertSame(array_column($rows['content'], 'id'), array_column($later->inventories()['content'], 'id'));
        }
    }

    public function testNonUtcAnchorIsRefused(): void
    {
        $this->expectException(\InvalidArgumentException::class);
        new QaVolumePlan(new \DateTimeImmutable('2026-11-24T12:00:00+01:00'));
    }

    /** A set derives the ids of its records from its name like the volume: under this name an overwrite would take the customers of the volume for its own. */
    public function testNoContentSetCanTakeTheNameOfTheVolume(): void
    {
        $files = new Filesystem();
        $root = sys_get_temp_dir() . '/qa-name-' . bin2hex(random_bytes(6));

        try {
            foreach (['agency', QaVolumePlan::OWNER] as $name) {
                $files->dumpFile($root . '/' . $name . '/set.json', '{}');
            }
            self::assertTrue(DemoSet::exists($root, 'agency'));
            self::assertFalse(DemoSet::exists($root, QaVolumePlan::OWNER));
        } finally {
            $files->remove($root);
        }
    }
}
