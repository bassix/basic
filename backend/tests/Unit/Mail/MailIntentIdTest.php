<?php

declare(strict_types=1);

namespace App\Tests\Unit\Mail;

use App\Core\Mail\Domain\MailIntentId;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** R-31-01: the intent ID is a UUID v5 over occasion, record, role and the lowercase address, so equal input names the same row. */
#[Group('critical')]
final class MailIntentIdTest extends TestCase
{
    public function testEqualInputGivesAnEqualIdRegardlessOfAddressCase(): void
    {
        $id = MailIntentId::derive('contact-operator', '019a0000-0000-7000-8000-000000000001', 'operator', 'Office@Example.com');

        self::assertSame($id, MailIntentId::derive('contact-operator', '019a0000-0000-7000-8000-000000000001', 'operator', 'office@example.com'));
        self::assertMatchesRegularExpression('/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/', $id);
    }

    public function testEveryPartOfTheKeyChangesTheId(): void
    {
        $base = MailIntentId::derive('contact-operator', 'rec-1', 'operator', 'a@example.com');

        self::assertNotSame($base, MailIntentId::derive('contact-confirmation', 'rec-1', 'operator', 'a@example.com'));
        self::assertNotSame($base, MailIntentId::derive('contact-operator', 'rec-2', 'operator', 'a@example.com'));
        self::assertNotSame($base, MailIntentId::derive('contact-operator', 'rec-1', 'visitor', 'a@example.com'));
        self::assertNotSame($base, MailIntentId::derive('contact-operator', 'rec-1', 'operator', 'b@example.com'));
    }
}
