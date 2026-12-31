<?php

declare(strict_types=1);

namespace App\Tests\Unit\Contact;

use App\Core\Contact\Application\ContactExtraFields;
use App\Core\Contact\Application\ContactRequestReceived;
use App\Core\Contact\Application\ContactRequests;
use App\Core\Contact\Application\ContactRules;
use App\Core\Contact\Application\ContactRulesReader;
use App\Core\Contact\Application\GetContactRules;
use App\Core\Contact\Application\PlanContactMails;
use App\Core\Contact\Domain\ContactRequest;
use App\Core\Contact\Domain\ContactRequestStatus;
use App\Core\Mail\Application\MailDispatcher;
use App\Core\Mail\Application\MailHistory;
use App\Core\Shared\Application\ModuleSettings;
use App\Core\Shared\Application\NotificationRequest;
use App\Core\Shared\Application\QueueBacklog;
use App\Core\Shared\Application\Rejected;
use App\Core\Site\Application\MailLimits;
use App\Core\Site\Application\MailLimitsReader;
use App\Core\Site\Application\MailRoutingReader;
use App\Core\Site\Application\OperatorMailFooter;
use App\Core\Site\Application\SiteBrand;
use App\Core\Site\Application\SiteBrandReader;
use App\Tests\Support\FixedClock;
use App\Tests\Support\MailFooterExample;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Psr\Log\NullLogger;

#[Group('critical')]
final class PlanContactMailsTest extends TestCase
{
    public function testContactSettingsRequireTheGlobalQueueLimit(): void
    {
        $limits = self::createStub(MailLimitsReader::class);
        $limits->method('__invoke')->willReturn(null, new MailLimits(22, 33));
        $settings = $this->createMock(ModuleSettings::class);
        $settings->expects(self::once())->method('read')->with('contact')->willReturn([
            'confirmation'   => true,
            'notifyOperator' => false,
            'retentionDays'  => 90,
        ]);
        $rules = new GetContactRules($settings, $limits);

        self::assertNull($rules());
        self::assertEquals(new ContactRules(true, false, 90, 22), $rules());
    }

    /** @return iterable<string, array{bool, bool, ContactRequestStatus, int, bool}> */
    public static function admission(): iterable
    {
        yield 'enabled' => [true, false, ContactRequestStatus::New, 1, true];

        yield 'off by default' => [false, false, ContactRequestStatus::New, 1, false];

        yield 'recipient cooldown' => [true, true, ContactRequestStatus::New, 1, false];

        yield 'quarantine' => [true, false, ContactRequestStatus::Spam, 1, false];

        yield 'queue budget' => [true, false, ContactRequestStatus::New, 0, false];
    }

    #[DataProvider('admission')]
    public function testConfirmationCarriesOnlyTheConfiguredFooterAndRespectsAdmission(bool $enabled, bool $recent, ContactRequestStatus $status, int $capacity, bool $sends): void
    {
        $clock = new FixedClock();
        $request = new ContactRequest('request-723', 'attacker-name-723', 'attacker-email-723@evil.invalid', 'attacker-subject-723', 'attacker-message-723 https://evil.invalid', 'en', $status, 'ip-hash', 'content-hash', [], $clock->now());
        $requests = self::createStub(ContactRequests::class);
        $requests->method('get')->willReturn($request);
        $brand = self::createStub(SiteBrandReader::class);
        $brand->method('__invoke')->willReturn(new SiteBrand('Example Site', 'en', ['en'], null, null, null));
        $rules = self::createStub(ContactRulesReader::class);
        $rules->method('__invoke')->willReturn(new ContactRules($enabled, false, 30, $capacity));
        $footer = self::createStub(OperatorMailFooter::class);
        $snapshot = MailFooterExample::snapshot();
        $footer->method('__invoke')->willReturn($snapshot);
        $history = self::createMock(MailHistory::class);
        $history->expects($enabled && ContactRequestStatus::New === $status ? self::once() : self::never())
            ->method('queuedAfter')->with(PlanContactMails::CONFIRMATION, $request->email, $clock->now()->modify('-24 hours'))->willReturn($recent);
        $queue = self::createStub(QueueBacklog::class);
        $queue->method('queued')->willReturn(0);
        $mails = self::createMock(MailDispatcher::class);
        $mails->method('isNew')->willReturn(true);
        $mails->expects($sends ? self::once() : self::never())->method('dispatch')
            ->willReturnCallback(static function (NotificationRequest $mail) use ($snapshot): string {
                self::assertSame([], $mail->fields);
                self::assertNull($mail->replyTo);
                self::assertSame($snapshot, $mail->branding->operatorFooter);
                self::assertSame('visitor', $mail->role);

                return 'intent-723';
            });
        $planner = new PlanContactMails($requests, $brand, $rules, self::createStub(MailRoutingReader::class), $mails, $history, $queue, $clock, new NullLogger(), $footer, new ContactExtraFields([]), self::createStub(\App\Core\Contact\Application\ContactAttachments::class));

        if (0 === $capacity) {
            $this->expectException(Rejected::class);
        }
        $planner(new ContactRequestReceived($request->id));
    }
}
