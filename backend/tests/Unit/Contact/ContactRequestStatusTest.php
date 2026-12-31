<?php

declare(strict_types=1);

namespace App\Tests\Unit\Contact;

use App\Core\Contact\Domain\ContactRequest;
use App\Core\Contact\Domain\ContactRequestStatus;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** R-32-24, R-95-13: a request moves freely within the inbox; the quarantine is neither entered nor left by a status change. */
#[Group('critical')]
final class ContactRequestStatusTest extends TestCase
{
    /** @return iterable<string, array{ContactRequestStatus, ContactRequestStatus, bool}> */
    public static function changes(): iterable
    {
        foreach (ContactRequestStatus::cases() as $from) {
            foreach (ContactRequestStatus::cases() as $to) {
                yield $from->value . ' to ' . $to->value => [$from, $to, \in_array($from->value, ['new', 'read', 'done'], true) && \in_array($to->value, ['new', 'read', 'done'], true)];
            }
        }
    }

    #[DataProvider('changes')]
    public function testAChangeIsAllowedOnlyWithinTheInbox(ContactRequestStatus $from, ContactRequestStatus $to, bool $allowed): void
    {
        $request = new ContactRequest('id', 'Name', 'a@example.org', null, 'Message text.', 'en', $from, 'ip', 'content', [], new \DateTimeImmutable());

        self::assertSame($allowed, $request->changeStatus($to));
        self::assertSame($allowed ? $to : $from, $request->status());
    }
}
