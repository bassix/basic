<?php

declare(strict_types=1);

namespace App\Tests\Integration\Contact;

use App\Core\Contact\Application\ContactActivities;
use App\Core\Contact\Application\ContactAttachmentFiles;
use App\Core\Contact\Application\ContactAttachments;
use App\Core\Contact\Application\ContactInbox;
use App\Core\Contact\Application\ContactReplies;
use App\Core\Contact\Application\ContactRequests;
use App\Core\Contact\Application\SendContactReply;
use App\Core\Contact\Domain\ContactActivity;
use App\Core\Contact\Domain\ContactAttachment;
use App\Core\Contact\Domain\ContactReply;
use App\Core\Contact\Domain\ContactRequest;
use App\Core\Contact\Domain\ContactRequestStatus;
use App\Core\Contact\Infrastructure\Scheduler\TrashSpamContactRequests;
use App\Core\Mail\Application\MailIntents;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Infrastructure\Scheduler\ScheduleProvider;
use Doctrine\DBAL\Connection;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Scheduler\Generator\MessageContext;
use Symfony\Component\Scheduler\Messenger\ServiceCallMessage;
use Symfony\Component\Uid\Uuid;

/** R-31-05, R-95-17: the daily task trashes `spam` requests older than 30 days and nothing else. */
#[Group('critical')]
final class TrashSpamContactRequestsTest extends KernelTestCase
{
    #[TestWith([true])]
    #[TestWith([false])]
    public function testOnlyEligibleSpamIsTrashedWithoutErasingContent(bool $active): void
    {
        $container = self::getContainer();
        $container->get(ModuleStates::class)->save('contact', $active);
        $requests = $container->get(ContactRequests::class);
        self::assertInstanceOf(ContactRequests::class, $requests);
        $now = $container->get(Clock::class)->now();
        $old = $now->modify('-31 days');
        $spam = $this->request('old-spam', ContactRequestStatus::Spam, $old);
        $spam->assign(Uuid::v7()->toRfc4122());
        $requests->add($spam);

        foreach (ContactRequestStatus::cases() as $status) {
            $untouchedStatus = ContactRequestStatus::Spam === $status ? ContactRequestStatus::New : $status;
            $requests->add($this->request('old-' . $status->value . '-untouched', $untouchedStatus, $old));
        }
        $requests->add($this->request('young-spam', ContactRequestStatus::Spam, $now->modify('-29 days')));
        $requests->add($this->request('boundary-spam', ContactRequestStatus::Spam, $now->modify('-30 days')));
        $reply = new ContactReply(Uuid::v7()->toRfc4122(), $spam->id, 'Preserved subject', 'Preserved reply', $old);
        $container->get(ContactReplies::class)->add($reply);
        $container->get(ContactActivities::class)->add(ContactActivity::note(
            Uuid::v7()->toRfc4122(),
            $spam->id,
            'Preserved note',
            Uuid::v7()->toRfc4122(),
            $old,
        ));
        $intent = MailIntent::queue(SendContactReply::OCCASION, $reply->id, 'visitor', $spam->email, ['message' => 'Preserved mail content'], $old);
        $container->get(MailIntents::class)->add($intent);
        $attachmentId = Uuid::v7()->toRfc4122();
        $container->get(ContactAttachments::class)->add(new ContactAttachment(
            $attachmentId,
            hash('sha256', $attachmentId),
            hash('sha256', 'owner'),
            'message.pdf',
            'application/pdf',
            15,
            $old,
            $spam->id,
        ));
        $files = $container->get(ContactAttachmentFiles::class);
        $source = tempnam(sys_get_temp_dir(), 'contact-trash-');
        self::assertIsString($source);

        try {
            file_put_contents($source, 'Preserved bytes');
            $files->put($attachmentId, $source, 15);
            $connection = $container->get(Connection::class);
            $before = $this->contactRows($connection);
            $task = $container->get(TrashSpamContactRequests::class);
            self::assertSame(1, $task());
            $after = $this->contactRows($connection);
            $expected = $before;
            $expected['contact_request'] = array_map(static function (array $row) use ($spam): array {
                if ($row['id'] === $spam->id) {
                    $row['status'] = 'trash';
                    $row['prior_status'] = 'spam';
                    ++$row['thread_order'];
                }

                return $row;
            }, $expected['contact_request']);
            $activities = $after['contact_activity'];
            $after['contact_activity'] = array_values(array_filter($activities, static fn (array $row): bool => 'trash' !== $row['kind']));
            self::assertSame($expected, $after, 'Every existing contact row, including the tombstone count, is preserved.');
            $added = array_values(array_filter($activities, static fn (array $row): bool => 'trash' === $row['kind']));
            self::assertCount(1, $added);
            self::assertSame($spam->id, $added[0]['contact_id']);
            self::assertSame('trash', $added[0]['status']);
            self::assertNull($added[0]['author_id'], 'The lifecycle actor is the system.');
            self::assertSame($spam->assigneeId, $requests->get($spam->id)?->assigneeId);
            $attachmentPath = $files->path($attachmentId) ?? throw new \LogicException('The attachment was erased.');
            self::assertSame('Preserved bytes', file_get_contents($attachmentPath));
            $mail = $connection->fetchAssociative('SELECT status, failure_reason, payload FROM mail_intent WHERE id = ?', [$intent->id]);
            self::assertIsArray($mail);
            self::assertSame('cancelled', $mail['status']);
            self::assertSame('contact_trashed', $mail['failure_reason']);
            self::assertStringContainsString('Preserved mail content', (string) $mail['payload']);
            $once = $this->contactRows($connection);
            self::assertSame(0, $task());
            self::assertSame($once, $this->contactRows($connection));
        } finally {
            $files->remove($attachmentId);
            unlink($source);
        }
    }

    public function testStaffRestoreRestartsTheThirtyDays(): void
    {
        $container = self::getContainer();
        $clock = new class() implements Clock {
            public \DateTimeImmutable $at;

            public function __construct()
            {
                $this->at = new \DateTimeImmutable('2031-04-01 10:00:00+00:00');
            }

            public function now(): \DateTimeImmutable
            {
                return $this->at;
            }
        };
        $container->set(Clock::class, $clock);
        $requests = $container->get(ContactRequests::class);
        $request = $this->request('restored-old-spam', ContactRequestStatus::Spam, $clock->now()->modify('-31 days'));
        $requests->add($request);
        $inbox = $container->get(ContactInbox::class);
        $actor = Uuid::v7()->toRfc4122();
        $inbox->trash($request->id, $actor);
        $task = $container->get(TrashSpamContactRequests::class);
        self::assertSame(0, $task());
        self::assertNull($requests->get($request->id)?->restoredAt());
        $inbox->restore($request->id, $actor);
        self::assertEquals($clock->now(), $requests->get($request->id)?->restoredAt());
        self::assertSame(0, $task());
        $clock->at = $clock->at->modify('+30 days');
        self::assertSame(0, $task(), 'Exactly thirty days is not older than thirty days.');
        $clock->at = $clock->at->modify('+1 second');
        self::assertSame(1, $task());
        self::assertSame(ContactRequestStatus::Trash, $requests->get($request->id)?->status());
        self::assertSame(ContactRequestStatus::Spam, $requests->get($request->id)?->restorationStatus());
        self::assertSame(0, $task());
    }

    public function testTheTaskIsPartOfTheDefaultSchedule(): void
    {
        self::getContainer()->get(ModuleStates::class)->save('contact', false);
        $schedule = self::getContainer()->get(ScheduleProvider::class)->getSchedule();
        $tasks = [];

        foreach ($schedule->getRecurringMessages() as $recurring) {
            $context = new MessageContext('default', $recurring->getId(), $recurring->getTrigger(), new \DateTimeImmutable());

            foreach ($recurring->getMessages($context) as $message) {
                if ($message instanceof ServiceCallMessage) {
                    $tasks[] = $message->getServiceId();
                }
            }
        }

        self::assertContains(TrashSpamContactRequests::class, $tasks);
    }

    /** @return array<string, list<array<string, mixed>>> */
    private function contactRows(Connection $connection): array
    {
        $rows = [];

        foreach ($connection->createSchemaManager()->introspectTableNames() as $name) {
            $table = $name->getUnqualifiedName()->getValue();

            if (str_starts_with($table, 'contact_')) {
                $rows[$table] = $connection->fetchAllAssociative('SELECT * FROM ' . $connection->quoteSingleIdentifier($table));
                usort($rows[$table], static fn (array $left, array $right): int => $left <=> $right);
            }
        }

        return $rows;
    }

    private function request(string $name, ContactRequestStatus $status, \DateTimeImmutable $createdAt): ContactRequest
    {
        return new ContactRequest(
            Uuid::v7()->toRfc4122(),
            $name,
            'visitor@example.org',
            null,
            'A message of at least ten characters.',
            'en',
            $status,
            hash('sha256', 'client'),
            hash('sha256', $name),
            [],
            $createdAt,
        );
    }
}
