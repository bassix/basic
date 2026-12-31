<?php

declare(strict_types=1);

namespace App\Tests\Unit\Mail;

use App\Core\Mail\Application\MailInternalRecipients;
use App\Core\Mail\Application\MailOutboxPrivacy;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class MailOutboxPrivacyTest extends TestCase
{
    public function testRoutingPortKeepsInternalAddressesOutOfRecipientsAndNestedContent(): void
    {
        $recipients = self::createStub(MailInternalRecipients::class);
        $recipients->method('recipients')->willReturn(['private-routing@example.invalid']);
        $privacy = new MailOutboxPrivacy($recipients);

        self::assertSame(['recipientRole' => 'internal'], $privacy->recipient('PRIVATE-routing@example.invalid'));
        self::assertSame(['recipient' => 'visitor@example.invalid'], $privacy->recipient('visitor@example.invalid'));
        self::assertSame(['content' => ['To: redacted'], 'version' => 7], $privacy->redact(['content' => ['To: PRIVATE-routing@example.invalid'], 'version' => 7]));
    }
}
