<?php

declare(strict_types=1);

namespace App\Tests\Integration\Fixtures;

use App\Core\Fixtures\DemoActivity;
use App\Core\Fixtures\DemoSet;
use App\Core\Fixtures\FixtureSafety;
use App\Core\Fixtures\QaVolumeActivity;
use App\Core\Fixtures\QaVolumePlan;
use App\Core\Fixtures\QaVolumeProgress;
use App\Core\Fixtures\V4SetRecords;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Domain\EmailAddress;
use App\Tests\Support\FixedClock;
use App\Tests\Support\QaVolumeSession;
use Doctrine\DBAL\Connection;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Filesystem\Filesystem;

final class ContactSectionTest extends KernelTestCase
{
    /** The first three positions are the original durable receipt kinds. */
    private const array TABLES = ['contact_request', 'contact_reply', 'contact_activity', 'mail_intent', 'mail_event', 'mail_delivery_report', 'messenger_messages'];

    public function testWebAgencyKeepsHistoryAndAssignmentReceipts(): void
    {
        $c = self::getContainer();
        $em = $c->get(EntityManagerInterface::class);
        $db = $em->getConnection();
        $set = DemoSet::read(__DIR__ . '/../../../../fixtures/demo', 'web-agency');
        $staff = User::active($set->uuid('staff', 'example'), EmailAddress::fromString('staff@example.invalid'), [Profile::Admin], 'unused-test-hash', 'en', new FixedClock()->now());
        $em->persist($staff);
        $em->flush();
        $activity = $c->get(DemoActivity::class);
        $activity->validate($set);
        $activity->load($set);
        self::assertSame([7, 2, 2, 49, 52, 3, 0], $this->counts($db));
        self::assertSame(7, $c->get(FixtureSafety::class)->inspect()['counts']['contact_request']);
        self::assertSame(6, (int) $db->fetchOne("SELECT COUNT(*) FROM mail_intent WHERE occasion = 'contact-operator' AND role = 'operator'"));
        $ownership = new V4SetRecords($db, 'ac');
        $ids = $ownership->read($set);

        foreach (array_slice(self::TABLES, 0, 3) as $kind => $table) {
            foreach ($db->fetchFirstColumn('SELECT id FROM ' . $table) as $id) {
                self::assertSame($id, $ids[$ownership->key($set, (string) $kind, $id)] ?? null);
            }
        }

        $em->remove($staff);
        $em->flush();
        $activity->load($set, true);
        self::assertSame([7, 2, 0, 49, 52, 3, 0], $this->counts($db));
        $activity->remove($set);
        self::assertSame([0, 0, 0, 0, 0, 0, 0], $this->counts($db));
    }

    public function testPruningAnEmptyRevisionRemovesOnlyTheOwnedThreadAndItsMail(): void
    {
        $c = self::getContainer();
        $db = $c->get(Connection::class);
        $activity = $c->get(DemoActivity::class);
        $files = new Filesystem();
        $root = __DIR__ . '/../../../var/contact-section-' . bin2hex(random_bytes(6));

        try {
            $files->dumpFile($root . '/mini/set.json', '{"name":"mini","receipt":"demo-mini-v1"}');
            $files->dumpFile($root . '/mini/activity.json', json_encode(['contacts' => [[
                'id'      => 'sample', 'name' => 'Example', 'email' => 'sample@example.invalid', 'locale' => 'en',
                'subject' => 'Sample', 'message' => 'Example request', 'status' => 'read',
                'reply'   => ['message' => 'Example reply', 'status' => 'accepted'],
            ]]], \JSON_THROW_ON_ERROR));
            $activity->load(DemoSet::read(__DIR__ . '/../../../../fixtures/demo', 'web-agency'));
            $before = $this->counts($db);
            $activity->load(DemoSet::read($root, 'mini'));
            self::assertSame($before[0] + 1, $this->counts($db)[0]);
            $files->remove($root . '/mini/activity.json');
            $activity->prune(DemoSet::read($root, 'mini'));
            self::assertSame($before, $this->counts($db));
        } finally {
            $files->remove($root);
        }
    }

    public function testQaActivityKeepsItsCheckpointAndWritesOnlyEnquiriesForContact(): void
    {
        $c = self::getContainer();
        $em = $c->get(EntityManagerInterface::class);
        $plan = new QaVolumePlan(new FixedClock()->now());
        $progress = new QaVolumeProgress($em, $c->get(Transaction::class), static function (): void {});
        QaVolumeSession::start($progress, $plan, $em);
        $c->get(QaVolumeActivity::class)->load($plan, $progress);
        self::assertSame('complete', $progress->state(QaVolumePlan::OWNER . ':activity:contacts'));
        self::assertSame([120, 0, 0, 0, 0, 0, 0], $this->counts($em->getConnection()));
    }

    /** @return list<int> */
    private function counts(Connection $db): array
    {
        return array_map(static fn (string $table): int => (int) $db->fetchOne('SELECT COUNT(*) FROM ' . $table), self::TABLES);
    }
}
