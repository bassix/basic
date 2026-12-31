<?php

declare(strict_types=1);

namespace App\Tests\Functional\Mail;

use App\Core\Mail\Application\ForgetMailRecords;
use App\Core\Mail\Application\MailIntents;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Infrastructure\Scheduler\RetainMailRecords;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Transaction;
use Doctrine\DBAL\Connection;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Uid\Uuid;

/** Delivery reports hold recipient addresses: the retention run and the erasure of a source remove them. */
final class DeliveryReportRetentionTest extends KernelTestCase
{
    public function testRetentionDeletesReportsOlderThanTheMetadataLifetimeAndKeepsRecentOnes(): void
    {
        self::bootKernel();
        $now = self::getContainer()->get(Clock::class)->now();
        $old = $this->report(Uuid::v7()->toRfc4122(), $now->modify('-400 days'));
        $recent = $this->report(Uuid::v7()->toRfc4122(), $now->modify('-2 days'));

        self::getContainer()->get(RetainMailRecords::class)();

        self::assertSame(0, $this->reports($old));
        self::assertSame(1, $this->reports($recent));
    }

    public function testErasingTheSourceDeletesItsReports(): void
    {
        self::bootKernel();
        $c = self::getContainer();
        $record = Uuid::v7()->toRfc4122();
        $intent = MailIntent::queueWithId(Uuid::v7()->toRfc4122(), 'contact-reply', $record, 'visitor', 'visitor@example.invalid', [], $c->get(Clock::class)->now(), null, null);
        $c->get(MailIntents::class)->add($intent);
        $this->report($intent->id, $c->get(Clock::class)->now());

        $c->get(Transaction::class)->runWriting(static fn () => $c->get(ForgetMailRecords::class)->forget('contact-reply', [$record]));

        self::assertSame(0, $this->reports($intent->id));
    }

    private function report(string $intentId, \DateTimeImmutable $at): string
    {
        self::getContainer()->get(Connection::class)->insert('mail_delivery_report', ['id' => Uuid::v7()->toRfc4122(), 'report_hash' => hash('sha256', $intentId), 'intent_id' => $intentId, 'address' => 'ghost@example.com', 'outcome' => 'hard', 'status_code' => '5.1.1', 'received_at' => $at->format('Y-m-d H:i:s')]);

        return $intentId;
    }

    private function reports(string $intentId): int
    {
        return (int) self::getContainer()->get(Connection::class)->fetchOne('SELECT COUNT(*) FROM mail_delivery_report WHERE intent_id = ?', [$intentId]);
    }
}
