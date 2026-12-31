<?php

declare(strict_types=1);

namespace App\Tests\Integration\Fixtures;

use App\Core\Fixtures\DemoActivity;
use App\Core\Fixtures\DemoSet;
use App\Core\Fixtures\QaVolumeActivity;
use App\Core\Fixtures\QaVolumeCampaigns;
use App\Core\Fixtures\QaVolumePlan;
use App\Core\Fixtures\QaVolumeProgress;
use App\Core\Fixtures\SetDemo;
use App\Core\Fixtures\V4SetRecords;
use App\Core\Newsletter\Domain\Subscriber;
use App\Core\Newsletter\Infrastructure\ContentSet\SetActivity;
use App\Core\Shared\Application\Transaction;
use App\Tests\Support\FixedClock;
use App\Tests\Support\QaVolumeSession;
use App\Tests\Support\TableSnapshot;
use Doctrine\DBAL\Connection;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;

final class ContentSetSectionTest extends KernelTestCase
{
    /** Baseline increments of the two historical writers, excluding the separate default list seed. */
    private const array TABLES = [
        'newsletter_list', 'newsletter_subscriber', 'newsletter_list_member', 'newsletter_consent',
        'newsletter_segment', 'newsletter_campaign', 'newsletter_campaign_recipient',
        'mail_intent', 'mail_event', 'mail_delivery_report',
    ];

    public function testWebAgencyHistoryKeepsRowCountsReceiptKindsAndQueue(): void
    {
        $c = self::getContainer();
        $db = $c->get(Connection::class);
        $set = DemoSet::read(__DIR__ . '/../../../../fixtures/demo', 'web-agency');
        $before = $this->counts($db);
        $queue = TableSnapshot::table($db, 'messenger_messages');
        $activity = $c->get(DemoActivity::class);
        $activity->validate($set);
        $activity->load($set);
        $this->assertHistory($db, $before, [2, 8, 6, 8, 2, 4, 6, 49, 52, 3]);
        self::assertSame($queue, TableSnapshot::table($db, 'messenger_messages'));
        $ownership = new V4SetRecords($db, 'ac');
        $ids = $ownership->read($set);

        foreach (self::TABLES as $index => $table) {
            foreach ($db->fetchFirstColumn('SELECT id FROM ' . $table) as $id) {
                self::assertSame($id, $ids[$ownership->key($set, (string) ($index + 3), $id)] ?? null);
            }
        }
    }

    public function testQaCheckpointsKeepRowCountsAndQueue(): void
    {
        $c = self::getContainer();
        $em = $c->get(EntityManagerInterface::class);
        $db = $em->getConnection();
        $plan = new QaVolumePlan(new FixedClock()->now());
        $progress = new QaVolumeProgress($em, $c->get(Transaction::class), static function (): void {});
        $before = $this->counts($db);
        $queue = TableSnapshot::table($db, 'messenger_messages');
        QaVolumeSession::start($progress, $plan, $em);
        $c->get(QaVolumeActivity::class)->load($plan, $progress);
        $c->get(QaVolumeCampaigns::class)->load($plan, $progress);
        $this->assertHistory($db, $before, [4, 300, 660, 300, 3, 3, 720, 720, 777, 57]);
        self::assertSame($queue, TableSnapshot::table($db, 'messenger_messages'));
    }

    public function testSubscriberCollisionRefusesBeforeAnyDataOrQueueChange(): void
    {
        $c = self::getContainer();
        $em = $c->get(EntityManagerInterface::class);
        $db = $em->getConnection();
        $set = DemoSet::read(__DIR__ . '/../../../../fixtures/demo', 'web-agency');
        self::assertInstanceOf(SetActivity::class, $set->parts['newsletter']);
        $em->persist(new Subscriber($set->uuid('foreign', 'subscriber'), $set->parts['newsletter']->subscribers[0]['email'], 'en', 'operator', new FixedClock()->now()));
        $em->flush();
        $snapshot = TableSnapshot::database($db);
        $queue = TableSnapshot::table($db, 'messenger_messages');

        try {
            $c->get(SetDemo::class)->loadSet($set, true);
            self::fail('Conflicting subscriber accepted.');
        } catch (\RuntimeException $error) {
            self::assertStringContainsString('conflicting email', $error->getMessage());
        }

        self::assertSame($snapshot, TableSnapshot::database($db));
        self::assertSame($queue, TableSnapshot::table($db, 'messenger_messages'));
    }

    /** @return list<int> */
    private function counts(Connection $db): array
    {
        return array_map(static fn (string $table): int => (int) $db->fetchOne('SELECT COUNT(*) FROM ' . $table), self::TABLES);
    }

    /** @param list<int> $before
     * @param list<int> $expected */
    private function assertHistory(Connection $db, array $before, array $expected): void
    {
        foreach ($this->counts($db) as $index => $actual) {
            self::assertSame($expected[$index], $actual - $before[$index], self::TABLES[$index]);
        }
        self::assertSame(0, (int) $db->fetchOne("SELECT COUNT(*) FROM mail_intent WHERE occasion = 'newsletter' AND status NOT IN ('accepted', 'failed')"));
    }
}
