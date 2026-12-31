<?php

declare(strict_types=1);

namespace App\Tests\Integration\Fixtures;

use App\Core\Blog\Domain\BlogContent;
use App\Core\Contact\Domain\ContactRequest;
use App\Core\Contact\Domain\ContactRequestStatus;
use App\Core\Fixtures\QaVolumeActivity;
use App\Core\Fixtures\QaVolumePlan;
use App\Core\Fixtures\QaVolumeProgress;
use App\Core\Fixtures\QaVolumeReadProgress;
use App\Core\Mail\Domain\MailSuppression;
use App\Core\Newsletter\Application\CampaignTarget;
use App\Core\Newsletter\Domain\ConsentRecord;
use App\Core\Newsletter\Domain\ListMembership;
use App\Core\Newsletter\Domain\NewsletterList;
use App\Core\Newsletter\Domain\Segment;
use App\Core\Newsletter\Domain\Subscriber;
use App\Core\Newsletter\Infrastructure\Persistence\DoctrineCampaignAudience;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Domain\FixtureLoad;
use App\Tests\Support\QaVolumeSession;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Bundle\FrameworkBundle\Test\MailerAssertionsTrait;

final class QaVolumeActivityTest extends KernelTestCase
{
    use MailerAssertionsTrait;

    public function testOwnedPopulationIsCompletePrivateRelationalAndPermanentlyInert(): void
    {
        $plan = $this->plan();
        $rows = $plan->inventories();
        $em = $this->entities();
        $foreign = new Subscriber($plan->uuid('foreign', 'subscriber'), 'foreign@example.invalid', 'en', 'foreign', $plan->anchor);
        $em->persist($foreign);
        $em->flush();
        $before = $this->sideEffects();
        $this->load($plan);
        $em->clear();

        foreach (['suppression' => MailSuppression::class, 'contact' => ContactRequest::class, 'subscriber' => Subscriber::class, 'consent' => ConsentRecord::class, 'list' => NewsletterList::class, 'membership' => ListMembership::class, 'segment' => Segment::class] as $kind => $class) {
            self::assertSame(\count($rows[$kind]), $em->getRepository($class)->count(['id' => array_column($rows[$kind], 'id')]));
        }
        $active = 0;

        foreach ($rows['suppression'] as $row) {
            $stored = $em->find(MailSuppression::class, $row['id']);
            self::assertNotNull($stored);
            self::assertEquals($row['at'], $stored->createdAt);
            $active += (int) $stored->isActive();
        }
        self::assertSame(225, $active);

        foreach ($rows['contact'] as $row) {
            $stored = $em->find(ContactRequest::class, $row['id']);
            self::assertNotNull($stored);
            self::assertSame($row['data']['status'], $stored->status()->value);
            self::assertStringStartsWith('[QA] ', $stored->message);
            $translations = $stored->extra()['translations'];
            self::assertIsArray($translations);
            self::assertSame(BlogContent::LOCALES, array_keys($translations));
        }
        $audience = new DoctrineCampaignAudience($em);

        foreach ($rows['subscriber'] as $index => $row) {
            $stored = $em->find(Subscriber::class, $row['id']);
            $consent = $em->find(ConsentRecord::class, $rows['consent'][$index]['id']);
            self::assertNotNull($stored);
            self::assertNotNull($consent);
            self::assertSame($row['data']['status'], $stored->status()->value);
            self::assertSame($stored->id, $consent->subscriberId);
            self::assertSame(ConsentRecord::SOURCE_DEMO, $consent->source);
            self::assertNull($stored->confirmHash());
            self::assertSame(0, $stored->mailsSent());
            self::assertFalse($audience->isConfirmed($stored->id));
            self::assertTrue($audience->isDemoAddress($stored->email));
        }
        self::assertSame(0, (int) $em->getConnection()->fetchOne("SELECT COUNT(*) FROM newsletter_subscriber WHERE email LIKE 'qa-volume-v1-%' AND (confirm_hash IS NOT NULL OR confirm_expires_at IS NOT NULL OR confirm_mailed_at IS NOT NULL)"));
        $pairs = [];
        $members = [];

        foreach ($rows['membership'] as $row) {
            $stored = $em->find(ListMembership::class, $row['id']);
            self::assertNotNull($stored);
            self::assertSame($row['links'], ['list' => $stored->listId, 'subscriber' => $stored->subscriberId]);
            self::assertNotNull($em->find(NewsletterList::class, $stored->listId));
            self::assertNotNull($em->find(Subscriber::class, $stored->subscriberId));
            $pairs[] = $stored->listId . ':' . $stored->subscriberId;
            $members[$stored->listId][] = $stored->subscriberId;
        }
        self::assertCount(660, array_unique($pairs));
        self::assertSame([300, 240, 60, 60], array_map(\count(...), array_values($members)));
        self::assertSame([], array_intersect($members[$rows['list'][2]['id']], $members[$rows['list'][3]['id']]));

        foreach ($rows['list'] as $index => $row) {
            $stored = $em->find(NewsletterList::class, $row['id']);
            self::assertNotNull($stored);
            self::assertFalse($stored->isPublic());
            self::assertSame($plan->labels('list', $index + 1), $stored->names());
            self::assertSame([], $audience->after('', 400, new CampaignTarget([$stored->id])));
        }

        foreach ($rows['segment'] as $row) {
            $stored = $em->find(Segment::class, $row['id']);
            self::assertNotNull($stored);
            self::assertSame(['list' => $row['links']['list'], 'source' => ConsentRecord::SOURCE_DEMO], $stored->criteria());
            self::assertSame([], $audience->perLocale(new CampaignTarget(criteria: $stored->criteria())));
        }

        // Later real-source evidence must never override the permanent append-only demo exclusion.
        foreach ($rows['subscriber'] as $row) {
            $em->find(Subscriber::class, $row['id'])?->adoptConsent($plan->anchor);
            $em->persist(new ConsentRecord($plan->uuid('later-consent', $row['id']), $row['id'], ConsentRecord::PURPOSE_NEWSLETTER, ConsentRecord::IMPORTED, 'later', 'en', ConsentRecord::SOURCE_IMPORT, $plan->anchor));
        }
        $em->flush();
        self::assertSame([], $audience->after('', 400, new CampaignTarget(criteria: ['source' => ConsentRecord::SOURCE_IMPORT])));
        self::assertSame([], $audience->perLocale(new CampaignTarget()));
        self::assertNotNull($em->find(Subscriber::class, $foreign->id));
        self::assertSame($before, $this->sideEffects());
        self::assertEmailCount(0);
    }

    public function testCompletedBatchesRetainEditsDeletionsAndOperatorLiftsOnRecovery(): void
    {
        $plan = $this->plan();
        $this->load($plan);
        $em = $this->entities();
        $suppression = $em->find(MailSuppression::class, $plan->uuid('suppression', '1'));
        $contact = $em->find(ContactRequest::class, $plan->uuid('contact', '1'));
        $subscriber = $em->find(Subscriber::class, $plan->uuid('subscriber', '1'));
        $list = $em->find(NewsletterList::class, $plan->uuid('list', '1'));
        self::assertNotNull($suppression);
        self::assertNotNull($contact);
        self::assertNotNull($subscriber);
        self::assertNotNull($list);
        $suppression->lift($plan->anchor, 'operator');
        $contact->changeStatus(ContactRequestStatus::Done);
        $subscriber->block();
        $list->change('operator-key', ['en' => 'Operator name'], false);
        $deleted = $em->find(ListMembership::class, $plan->inventories()['membership'][0]['id']);
        $deletedContact = $em->find(ContactRequest::class, $plan->uuid('contact', '2'));
        self::assertNotNull($deleted);
        self::assertNotNull($deletedContact);
        $em->remove($deleted);
        $em->remove($deletedContact);
        $em->flush();
        $em->clear();
        $recovered = $this->progress()->plan($plan->anchor->modify('+1 year'));
        self::assertEquals($plan->anchor, $recovered->anchor);
        $this->load($recovered);
        $em->clear();
        self::assertFalse($em->find(MailSuppression::class, $suppression->id)?->isActive());
        self::assertSame(ContactRequestStatus::Done, $em->find(ContactRequest::class, $contact->id)?->status());
        self::assertSame('blocked', $em->find(Subscriber::class, $subscriber->id)?->status()->value);
        self::assertSame('operator-key', $em->find(NewsletterList::class, $list->id)?->key());
        self::assertNull($em->find(ListMembership::class, $deleted->id));
        self::assertNull($em->find(ContactRequest::class, $deletedContact->id));
    }

    public function testNewsletterFailureRollsBackSubscribersEvidenceRelationsAndReceiptTogether(): void
    {
        $em = $this->entities();
        $plan = $this->plan();
        $progress = new QaVolumeProgress($em, self::getContainer()->get(Transaction::class), static function () use ($em): void {
            foreach ($em->getUnitOfWork()->getScheduledEntityInsertions() as $entity) {
                if ($entity instanceof Subscriber) {
                    $em->flush();

                    throw new \DomainException('Injected failure after newsletter flush.');
                }
            }
        });
        QaVolumeSession::start($progress, $plan, $this->entities());

        try {
            new QaVolumeActivity($em)->load($plan, $progress);
            self::fail('Injected newsletter failure was ignored.');
        } catch (\DomainException) {
            foreach (['subscriber' => Subscriber::class, 'consent' => ConsentRecord::class, 'list' => NewsletterList::class, 'membership' => ListMembership::class, 'segment' => Segment::class] as $kind => $class) {
                self::assertSame(0, $em->getRepository($class)->count(['id' => array_column($plan->inventories()[$kind], 'id')]));
            }
            self::assertSame('planned', $progress->state(QaVolumePlan::OWNER . ':activity:newsletter'));
            self::assertSame(230, $em->getRepository(MailSuppression::class)->count(['id' => array_column($plan->inventories()['suppression'], 'id')]));
            self::assertSame(120, $em->getRepository(ContactRequest::class)->count(['id' => array_column($plan->inventories()['contact'], 'id')]));
        }
    }

    #[DataProvider('collisions')]
    public function testForeignIdsAndNaturalKeysRefuseWithoutMutation(string $kind, bool $sameId): void
    {
        $plan = $this->plan();
        $row = $plan->inventories()[$kind][0];
        $id = $sameId ? $row['id'] : $plan->uuid('foreign', $kind);
        $foreign = match ($kind) {
            'suppression' => new MailSuppression($id, $row['data']['address'], 'manual', '', $plan->anchor),
            'contact'     => new ContactRequest($id, 'Foreign', $row['data']['address'], null, 'Sentinel', 'en', ContactRequestStatus::New, '', '', [], $plan->anchor),
            'subscriber'  => new Subscriber($id, $row['data']['address'], 'en', 'foreign', $plan->anchor),
            'list'        => new NewsletterList($id, $row['data']['listKey'], ['en' => 'Foreign'], false, $plan->anchor),
            'membership'  => new ListMembership($id, $row['links']['list'], $row['links']['subscriber'], $plan->anchor),
            'consent'     => new ConsentRecord($id, $row['links']['subscriber'], 'newsletter', 'requested', 'foreign', 'en', 'form', $plan->anchor),
            'segment'     => new Segment($id, 'Foreign', [], $plan->anchor),
            default       => throw new \LogicException('Unknown collision kind.'),
        };
        $em = $this->entities();
        $before = $em->getRepository(FixtureLoad::class)->count([]);
        $em->persist($foreign);
        $em->flush();

        try {
            new QaVolumeActivity($em)->preflight($plan, new QaVolumeReadProgress($em));
            self::fail('Foreign collision accepted.');
        } catch (\DomainException) {
            self::assertSame($before, $em->getRepository(FixtureLoad::class)->count([]));
            self::assertSame($foreign, $em->find($foreign::class, $id));
            self::assertSame(1, $em->getRepository($foreign::class)->count(['id' => $id]));
        }
    }

    /** @return iterable<array{string, bool}> */
    public static function collisions(): iterable
    {
        foreach (['suppression', 'contact', 'subscriber', 'list', 'membership', 'consent', 'segment'] as $kind) {
            yield [$kind, true];

            if (!\in_array($kind, ['consent', 'segment'], true)) {
                yield [$kind, false];
            }
        }
    }

    private function load(QaVolumePlan $plan): void
    {
        $activity = new QaVolumeActivity($this->entities());
        $activity->preflight($plan, new QaVolumeReadProgress($this->entities()));
        $progress = $this->progress();
        QaVolumeSession::start($progress, $plan, $this->entities());
        $activity->load($plan, $progress);
    }

    private function plan(): QaVolumePlan
    {
        return new QaVolumePlan(new \DateTimeImmutable('2026-11-25T00:00:00Z'));
    }

    private function progress(): QaVolumeProgress
    {
        return new QaVolumeProgress($this->entities(), self::getContainer()->get(Transaction::class), static function (): void {});
    }

    /** @return array<string, int> */
    private function sideEffects(): array
    {
        $counts = [];

        foreach (['mail_intent', 'mail_event', 'mail_delivery_report', 'mail_archive', 'messenger_messages', 'app_user'] as $table) {
            $counts[$table] = (int) $this->entities()->getConnection()->fetchOne('SELECT COUNT(*) FROM ' . $table);
        }

        return $counts;
    }

    private function entities(): EntityManagerInterface
    {
        return self::getContainer()->get(EntityManagerInterface::class);
    }
}
