<?php

declare(strict_types=1);

namespace App\Tests\Unit\Newsletter;

use App\Core\Mail\Application\ForgetMailRecords;
use App\Core\Newsletter\Application\CampaignRecipients;
use App\Core\Newsletter\Application\ConsentRecords;
use App\Core\Newsletter\Application\EraseSubscriber;
use App\Core\Newsletter\Application\NewsletterErasureLedger;
use App\Core\Newsletter\Application\NewsletterErasures;
use App\Core\Newsletter\Application\NewsletterLists;
use App\Core\Newsletter\Application\NewsletterTokens;
use App\Core\Newsletter\Application\Subscribers;
use App\Core\Newsletter\Domain\Subscriber;
use App\Core\Newsletter\Domain\SubscriberStatus;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\QueueBacklog;
use App\Core\Shared\Application\Transaction;
use App\Tests\Support\FixedClock;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Psr\Log\NullLogger;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\SharedLockInterface;
use Symfony\Component\Lock\Store\InMemoryStore;

#[Group('critical')]
final class EraseSubscriberTest extends TestCase
{
    private const int BATCH_SIZE = 500;
    private const int BACKLOG_SIZE = self::BATCH_SIZE + 3;
    private const int RUN_SECONDS = 30;

    public function testRetentionContinuesPastAFullBatchWithTimeLeft(): void
    {
        $rows = $this->backlog();
        $retention = $this->retentionFor($rows, new FixedClock());

        self::assertSame(self::BACKLOG_SIZE, $retention->trashPending(self::RUN_SECONDS));
        self::assertCount(self::BACKLOG_SIZE, $this->withStatus($rows, SubscriberStatus::Trash));
        self::assertCount(0, $this->withStatus($rows, SubscriberStatus::Pending));
    }

    public function testRetentionStopsAtTheBudgetAndResumesNextRun(): void
    {
        $rows = $this->backlog();
        $start = new FixedClock()->now();
        $deadline = $start->modify('+' . self::RUN_SECONDS . ' seconds');
        $clock = self::createStub(Clock::class);
        // Start, eligibility cutoff, first batch boundary, then the second run's start and cutoff at that same time.
        $clock->method('now')->willReturn($start, $start, $deadline, $deadline, $deadline);
        $retention = $this->retentionFor($rows, $clock);

        self::assertSame(self::BATCH_SIZE, $retention->trashPending(self::RUN_SECONDS));
        self::assertCount(self::BATCH_SIZE, $this->withStatus($rows, SubscriberStatus::Trash));
        self::assertCount(self::BACKLOG_SIZE - self::BATCH_SIZE, $this->withStatus($rows, SubscriberStatus::Pending));

        self::assertSame(self::BACKLOG_SIZE - self::BATCH_SIZE, $retention->trashPending(self::RUN_SECONDS));
        self::assertCount(self::BACKLOG_SIZE, $this->withStatus($rows, SubscriberStatus::Trash));
        self::assertCount(0, $this->withStatus($rows, SubscriberStatus::Pending));
    }

    public function testRetentionReleasesAdmissionBetweenSubscribersAndRechecksUnderBothLocks(): void
    {
        $clock = new FixedClock('2031-03-04T10:00:00Z');
        $rows = [];

        foreach (['first', 'changed', 'last'] as $id) {
            $rows[] = new Subscriber($id, $id . '@example.org', 'en', 'v1', $clock->now()->modify('-100 days'));
        }
        $probeFactory = new LockFactory(new InMemoryStore());
        $locks = self::createMock(LockFactory::class);
        $previous = null;
        $locks->expects(self::exactly(6))->method('createLock')->willReturnCallback(static function (string $resource) use ($probeFactory, &$previous): SharedLockInterface {
            if (QueueBacklog::ADMISSION_LOCK === $resource) {
                $probe = $probeFactory->createLock(QueueBacklog::ADMISSION_LOCK);
                self::assertTrue($probe->acquire(), 'Mail admission is free between subscribers.');
                $probe->release();

                if (null !== $previous) {
                    $probe = $probeFactory->createLock($previous);
                    self::assertTrue($probe->acquire(), 'The preceding subscriber lock was released.');
                    $probe->release();
                }
            } else {
                self::assertStringStartsWith('newsletter-subscriber-', $resource);
                self::assertFalse($probeFactory->createLock(QueueBacklog::ADMISSION_LOCK)->acquire(), 'Admission precedes the subscriber lock, as in staff actions.');
                $previous = $resource;
            }

            return $probeFactory->createLock($resource);
        });
        $subscribers = self::createMock(Subscribers::class);
        $subscribers->expects(self::exactly(4))->method('pendingSince')->willReturnCallback(static function (\DateTimeImmutable $before, \DateTimeImmutable $unmailedBefore, \DateTimeImmutable $signupBefore, int $limit, ?string $id = null) use ($rows, $probeFactory): array {
            $admission = $probeFactory->createLock(QueueBacklog::ADMISSION_LOCK);
            self::assertSame(null === $id, $admission->acquire(), 'Admission protects the per-subscriber recheck only.');

            if (null === $id) {
                $admission->release();

                return $rows;
            }
            self::assertSame(1, $limit);
            self::assertFalse($probeFactory->createLock('newsletter-subscriber-' . $id)->acquire(), 'Eligibility is rechecked with the subscriber locked.');

            return 'changed' === $id ? [] : array_values(array_filter($rows, static fn (Subscriber $row): bool => $row->id === $id));
        });
        $subscribers->expects(self::exactly(2))->method('save')->willReturnCallback(static function (Subscriber $subscriber): void {
            self::assertSame(SubscriberStatus::Trash, $subscriber->status());
        });
        $transaction = self::createMock(Transaction::class);
        $transaction->expects(self::exactly(3))->method('runWriting')->willReturnCallback(static fn (callable $work): mixed => $work());
        $retention = new EraseSubscriber($subscribers, self::createStub(ConsentRecords::class), self::createStub(NewsletterErasures::class), new NewsletterTokens(str_repeat('x', 32), 'https://example.org', $clock, 90), self::createStub(ForgetMailRecords::class), self::createStub(CampaignRecipients::class), self::createStub(NewsletterLists::class), self::createStub(NewsletterErasureLedger::class), $transaction, $clock, new NullLogger(), $locks);

        self::assertSame(2, $retention->trashPending());
        self::assertSame(SubscriberStatus::Pending, $rows[1]->status(), 'A subscriber that stopped being eligible is left alone.');
        self::assertTrue($probeFactory->createLock('newsletter-subscriber-last')->acquire(), 'The final lock is released too.');
        self::assertTrue($probeFactory->createLock(QueueBacklog::ADMISSION_LOCK)->acquire(), 'Admission is free after the final subscriber.');
    }

    /** @return list<Subscriber> */
    private function backlog(): array
    {
        $rows = [];
        $created = new FixedClock()->now()->modify('-100 days');

        for ($i = 0; $i < self::BACKLOG_SIZE; ++$i) {
            $id = (string) $i;
            $rows[] = new Subscriber($id, 'old' . $id . '@example.org', 'en', 'v1', $created);
        }

        return $rows;
    }

    /**
     * @param list<Subscriber> $rows
     *
     * @return list<Subscriber>
     */
    private function withStatus(array $rows, SubscriberStatus $status): array
    {
        return array_values(array_filter($rows, static fn (Subscriber $row): bool => $status === $row->status()));
    }

    /** @param list<Subscriber> $rows */
    private function retentionFor(array $rows, Clock $clock): EraseSubscriber
    {
        $subscribers = self::createStub(Subscribers::class);
        $subscribers->method('pendingSince')->willReturnCallback(function (
            \DateTimeImmutable $before,
            \DateTimeImmutable $unmailedBefore,
            \DateTimeImmutable $signupBefore,
            int $limit,
            ?string $id = null,
        ) use ($rows): array {
            $pending = $this->withStatus($rows, SubscriberStatus::Pending);
            $matching = array_filter($pending, static fn (Subscriber $row): bool => null === $id || $id === $row->id);

            return \array_slice(array_values($matching), 0, $limit);
        });
        $transaction = self::createStub(Transaction::class);
        $transaction->method('runWriting')->willReturnCallback(static fn (callable $work): mixed => $work());

        return new EraseSubscriber(
            $subscribers,
            self::createStub(ConsentRecords::class),
            self::createStub(NewsletterErasures::class),
            new NewsletterTokens(str_repeat('x', 32), 'https://example.org', $clock, 90),
            self::createStub(ForgetMailRecords::class),
            self::createStub(CampaignRecipients::class),
            self::createStub(NewsletterLists::class),
            self::createStub(NewsletterErasureLedger::class),
            $transaction,
            $clock,
            new NullLogger(),
            new LockFactory(new InMemoryStore()),
        );
    }
}
