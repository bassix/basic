<?php

declare(strict_types=1);

namespace App\Tests\Integration\Mail;

use App\Core\Mail\Application\MailIntents;
use App\Core\Mail\Application\SendMailIntent;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Mail\Domain\MailIntentStatus;
use App\Core\Shared\Application\BrandingSnapshot;
use App\Core\Shared\Application\NotificationRequest;
use App\Tests\Support\FixedClock;
use App\Tests\Support\MailLogoAssertions;
use App\Tests\Support\MailWorker;
use App\Tests\Support\RecordingTransport;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Bundle\FrameworkBundle\Test\MailerAssertionsTrait;
use Symfony\Component\Messenger\Exception\RecoverableMessageHandlingException;
use Symfony\Component\Mime\Email;
use Symfony\Contracts\EventDispatcher\EventDispatcherInterface;

/**
 * R-95-50, R-95-52, R-95-53, R-95-56, R-95-61 and R-95-70: the message is built with the Mime API from the snapshot
 * (address roles, one recipient, no Cc/Bcc), rendered through the layout with escaped plaintext fields, locale fallback
 * and a project override of one partial; canaries stay visible text; the worker's log holds no address or field.
 */
#[Group('critical')]
final class MailMessageTest extends KernelTestCase
{
    use MailerAssertionsTrait;
    use MailLogoAssertions;

    public function testProductionRefusesOnlyTheAffectedOperatorNotification(): void
    {
        $container = self::getContainer();
        $policy = new \App\Core\Shared\Application\OperatorDelivery('prod');
        $container->set(\App\Core\Shared\Application\OperatorDelivery::class, $policy);
        MailWorker::settings($container);
        $dispatcher = $container->get(\App\Core\Mail\Application\MailDispatcher::class);
        self::assertInstanceOf(\App\Core\Mail\Application\MailDispatcher::class, $dispatcher);
        $brand = new BrandingSnapshot('Company', 'en', ['en']);
        $staff = $container->get(\App\Core\Identity\Application\StaffMails::class);
        self::assertInstanceOf(\App\Core\Identity\Application\StaffMails::class, $staff);
        $missing = $staff->toSystem('password-reset-requests', MailWorker::RECORD_ID)[0];
        $outbox = $container->get(\App\Core\Mail\Application\MailOutbox::class);
        self::assertInstanceOf(\App\Core\Mail\Application\MailOutbox::class, $outbox);
        $reserved = new NotificationRequest('contact-operator', MailWorker::RECORD_ID, 'operator', 'private@sub.Example.com', 'en', $brand);

        foreach (['operator_recipient_missing' => $missing, 'operator_recipient_reserved' => $reserved] as $reason => $request) {
            self::assertFalse($dispatcher->isNew($request));
            $id = $dispatcher->dispatch($request);
            self::assertSame($id, $dispatcher->dispatch($request));
            $intent = MailWorker::intent($container, new SendMailIntent($id));
            self::assertSame(MailIntentStatus::Failed, $intent->status());
            self::assertSame($reason, $intent->failureReason());
            self::assertNull($intent->payload());
            self::assertFalse($intent->isBudgeted());
            $detail = $outbox->detail($id, 'admin');
            self::assertSame($reason, $detail['failureReason'] ?? null);
            self::assertSame('internal', $detail['recipientRole'] ?? null);
            self::assertStringNotContainsString('private@', json_encode($detail, JSON_THROW_ON_ERROR));
        }

        $filter = ['page' => 1, 'limit' => 10, 'kind' => null, 'sending' => null, 'filing' => null, 'from' => null, 'to' => null, 'q' => 'private@sub.example.com'];
        self::assertSame(0, $outbox->list($filter, 'admin')['total']);
        $server = new RecordingTransport();
        $worker = MailWorker::handler($container, $server, delivery: $policy);
        $old = MailWorker::queue($container, 'private@internal.invalid', 'system');
        $worker($old);
        self::assertSame('operator_recipient_reserved', MailWorker::intent($container, $old)->failureReason());

        foreach (['operator' => 'office@company.org', 'visitor' => 'visitor@example.net', 'system' => 'qa@company.test'] as $role => $address) {
            $next = MailWorker::queue($container, $address, $role);
            $worker($next);
            self::assertSame(MailIntentStatus::Accepted, MailWorker::intent($container, $next)->status());
        }
        self::assertCount(3, $server->accepted);
        $handler = $container->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);
        $reasons = [];

        foreach ($handler->getRecords() as $record) {
            if ('Operator notification not sent.' === $record->message) {
                $reasons[] = $record->context['reason'] ?? null;
                self::assertStringNotContainsString('@', json_encode($record->context, \JSON_THROW_ON_ERROR));
            }
        }
        self::assertSame(['operator_recipient_missing', 'operator_recipient_reserved', 'operator_recipient_reserved'], $reasons);
    }

    public function testAnOldQueuePayloadWithoutFooterStillReachesTransportAcceptance(): void
    {
        $container = self::getContainer();
        $request = new NotificationRequest('probe-notice', MailWorker::RECORD_ID, 'visitor', 'visitor@example.org', 'en', new BrandingSnapshot('Old Site', 'en', ['en']), ['name' => 'Ada', 'subject' => 'Hello', 'message' => 'Old message']);
        $data = $request->toArray();
        unset($data['branding']['operatorFooter']);
        $intent = MailIntent::queue('probe-notice', MailWorker::RECORD_ID, 'visitor', $request->address, ['request' => $data, 'sender' => ['from' => 'noreply@example.com']], new FixedClock()->now());
        $intents = $container->get(MailIntents::class);
        self::assertInstanceOf(MailIntents::class, $intents);
        $intents->add($intent);
        $this->send(new SendMailIntent($intent->id));

        self::assertEmailCount(1);
        self::assertStringEndsWith("--\nOld Site", trim((string) $this->email()->getTextBody()));
        self::assertEmailHtmlBodyContains($this->email(), 'project-footer-override Old Site');
    }

    public function testTheOperatorMailCarriesTheSenderRolesAndTheVisitorOnlyAsReplyTo(): void
    {
        $server = $this->send(MailWorker::queue(self::getContainer()));

        self::assertEmailCount(1);
        $email = $this->email();
        self::assertEmailHeaderSame($email, 'From', 'noreply@example.com');
        self::assertEmailHeaderSame($email, 'To', 'office@example.com');
        self::assertEmailHeaderSame($email, 'Reply-To', 'ada@example.net');
        self::assertEmailHeaderSame($email, 'Subject', 'Probe from Ada: Hello');
        self::assertCount(1, $email->getTo());
        self::assertSame([], $email->getCc());
        self::assertSame([], $email->getBcc());
        self::assertSame(['bounce@example.com'], $server->envelopeSenders, 'The envelope sender is the bounce address.');
        self::assertEmailHtmlBodyContains($email, 'From Ada: Hello');
        self::assertEmailHtmlBodyContains($email, 'Hello<br />');
        self::assertEmailHtmlBodyNotContains($email, 'border-top:4px');
        self::assertMailLogo((string) $email->getHtmlBody(), 'https://example.com/assets/brand/logo.svg');
        self::assertSame('https://example.com/assets/brand/logo.svg', \Dom\HTMLDocument::createFromString((string) $email->getHtmlBody())->querySelector('img')?->getAttribute('src'));
        self::assertEmailHtmlBodyContains($email, 'project-footer-override Example Site');
        self::assertEmailHtmlBodyNotContains($email, '{{');
        self::assertEmailTextBodyContains($email, "Hello\nthere");
        self::assertStringStartsWith("Probe from Ada: Hello\n\n", (string) $email->getTextBody(), 'The text part starts with the heading, not the site name.');
        self::assertEmailHtmlBodyNotContains($email, 'ada@example.net');
        self::assertEmailHtmlBodyNotContains($email, 'noreply@example.com');
        self::assertStringNotContainsString('src="http', str_replace('src="https://example.com/assets/brand/logo.svg"', '', (string) $email->getHtmlBody()), 'No external resource except the logo (R-95-56).');
    }

    public function testBuiltSubjectsSurviveRejectionAndRetainedMailKeepsItsSnapshot(): void
    {
        $container = self::getContainer();
        MailWorker::settings($container);

        foreach (['password-changed', 'contact-reply'] as $kind) {
            $message = MailWorker::queue($container, occasion: $kind);
            $worker = MailWorker::handler($container, new RecordingTransport([RecordingTransport::REJECT, RecordingTransport::ACCEPT]));

            try {
                $worker($message);
                self::fail('The first SMTP attempt must be rejected.');
            } catch (RecoverableMessageHandlingException) {
                $intent = MailWorker::intent($container, $message);
                $subject = 'contact-reply' === $kind ? 'Hello' : 'Your password was changed – Example Site';
                self::assertSame($subject, $intent->subject());
                self::assertSame('contact-reply' === $kind, null !== $intent->snapshotSha256());
                $snapshot = $intent->snapshotSha256();
            }
            $worker($message);
            $accepted = MailWorker::intent($container, $message);
            self::assertSame(MailIntentStatus::Accepted, $accepted->status());
            self::assertSame($subject, $accepted->subject());
            self::assertSame($snapshot, $accepted->snapshotSha256());
            self::assertNull($accepted->payload());
        }
    }

    public function testTheVisitorMailRepliesToThePublicAddressAndIgnoresAReplyToField(): void
    {
        $this->send(MailWorker::queue(self::getContainer(), 'ada@example.net', 'visitor', ['name' => 'Ada', 'subject' => 'Thanks', 'message' => 'We received your request.'], 'canary-reply@example.invalid'));

        $email = $this->email();
        self::assertEmailHeaderSame($email, 'To', 'ada@example.net');
        self::assertEmailHeaderSame($email, 'Reply-To', 'hello@example.com');
        self::assertStringNotContainsString('canary-reply', $email->toString());
    }

    public function testCanariesStayVisibleTextAddNoHeaderAndLeaveFromUnchanged(): void
    {
        $fields = ['name' => '<script>alert(1)</script>', 'subject' => "\"><img src=x onerror=alert(1)>\r\nBcc: victim@example.invalid", 'message' => "Hi\r\nBcc: victim2@example.invalid\r\n<b>bold</b>"];
        $this->send(MailWorker::queue(self::getContainer(), fields: $fields));

        $email = $this->email();
        $headers = $email->getPreparedHeaders()->toString();
        self::assertDoesNotMatchRegularExpression('/\r\n(?! )Bcc:/i', $headers, 'The CRLF canary folds into the subject, it never starts a header.');
        self::assertSame(['From', 'To', 'Subject', 'Message-ID', 'Date', 'X-Basic-Intent', 'X-Basic-Proof', 'Reply-To', 'MIME-Version'], array_map(static fn ($header) => $header->getName(), iterator_to_array($email->getPreparedHeaders()->all(), false)));
        self::assertNull($email->getHeaders()->get('Bcc'));
        self::assertSame([], $email->getBcc());
        self::assertEmailHeaderSame($email, 'From', 'noreply@example.com');
        self::assertEmailHeaderSame($email, 'Subject', 'Probe from <script>alert(1)</script>: "><img src=x onerror=alert(1)> Bcc: victim@example.invalid');
        self::assertEmailHtmlBodyContains($email, '&lt;script&gt;alert(1)&lt;/script&gt;');
        self::assertEmailHtmlBodyContains($email, '&quot;&gt;&lt;img src=x onerror=alert(1)&gt;');
        self::assertEmailHtmlBodyContains($email, '&lt;b&gt;bold&lt;/b&gt;');
        self::assertEmailHtmlBodyNotContains($email, '<script>');
        self::assertEmailHtmlBodyNotContains($email, '<img src=x');
        self::assertEmailHtmlBodyNotContains($email, '<b>');
        self::assertMailLogo((string) $email->getHtmlBody(), 'https://example.com/assets/brand/logo.svg');
        self::assertSame('Example Site', \Dom\HTMLDocument::createFromString((string) $email->getHtmlBody())->querySelector('.mail-logo')?->getAttribute('alt'));
        self::assertEmailTextBodyContains($email, '<script>alert(1)</script>');
        self::assertEmailTextBodyContains($email, 'Bcc: victim2@example.invalid');
        self::assertCount(0, \Dom\HTMLDocument::createFromString((string) $email->getHtmlBody())->querySelectorAll('a'), 'No link from a field (the layout itself links nothing).');
        self::assertSame([], $email->getAttachments());
    }

    public function testTheLocaleSelectsTheTemplateAndFallsBackToEnglish(): void
    {
        $container = self::getContainer();
        $this->send(MailWorker::queue($container, locale: 'de'));
        self::assertEmailHeaderSame($this->email(), 'Subject', 'Probe von Ada: Hello');

        $this->send(MailWorker::queue($container, 'other@example.com', fields: ['message' => 'Press', 'url' => 'https://example.com/go', 'label' => 'Go'], locale: 'de', occasion: 'probe-button'));
        $email = $this->email(1);
        self::assertEmailHeaderSame($email, 'Subject', 'Example Site', 'No German template: the English one, whose subject is the site name.');
        self::assertSame('Go', trim(\Dom\HTMLDocument::createFromString((string) $email->getHtmlBody())->querySelector('a[href="https://example.com/go"]')->textContent ?? ''));

        $this->send(MailWorker::queue($container, 'third@example.com', fields: ['message' => 'Press', 'url' => 'javascript:alert(1)', 'label' => 'Go'], occasion: 'probe-button'));
        self::assertNull(\Dom\HTMLDocument::createFromString((string) $this->email(2)->getHtmlBody())->querySelector('a[href^="javascript:"]'));
    }

    public function testBrandingValuesAreCheckedBeforeTheyReachInlineCss(): void
    {
        $branding = new BrandingSnapshot('Example Site', 'en', ['en'], 'red;background:url(https://evil.invalid/x)', null, null, 'http://evil.invalid/logo.png');
        $this->send(MailWorker::queue(self::getContainer(), branding: $branding));

        $email = $this->email();
        self::assertEmailHtmlBodyNotContains($email, 'evil.invalid');
        self::assertMailLogo((string) $email->getHtmlBody());
        self::assertEmailHtmlBodyNotContains($email, 'border-top:4px');
    }

    public function testTheWorkerLogHoldsIdResultAndDurationButNoAddressFieldOrServerText(): void
    {
        $container = self::getContainer();
        MailWorker::settings($container);
        $address = 'canary-' . bin2hex(random_bytes(4)) . '@example.invalid';
        $canary = 'canary-field-' . bin2hex(random_bytes(6));
        $message = MailWorker::queue($container, $address, fields: ['name' => $canary, 'subject' => $canary, 'message' => $canary], replyTo: 'canary-reply@example.invalid');
        $worker = MailWorker::handler($container, new RecordingTransport([RecordingTransport::REJECT, RecordingTransport::ACCEPT]));

        try {
            $worker($message);
            self::fail('The first send is rejected.');
        } catch (RecoverableMessageHandlingException) {
        }
        $worker($message);
        $worker(new SendMailIntent('019a0000-0000-7000-8000-00000000dead'));

        $handler = $container->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);
        $log = '';
        $results = [];

        foreach ($handler->getRecords() as $record) {
            $log .= $record->message . json_encode([$record->context, $record->extra], \JSON_THROW_ON_ERROR);

            if (str_starts_with($record->message, 'Mail intent ')) {
                $results[] = [$record->message, $record->context['result'] ?? null, isset($record->context['durationMs']), $record->context['intentId'] ?? null];
            }
        }
        self::assertSame([
            ['Mail intent rejected.', 'queued', true, $message->intentId],
            ['Mail intent accepted.', 'accepted', true, $message->intentId],
            ['Mail intent not found, message dropped.', null, false, '019a0000-0000-7000-8000-00000000dead'],
        ], $results);
        self::assertStringContainsString('"reason":"smtp_550"', $log);

        foreach ([$address, $canary, 'canary-reply', 'canary-smtp-text', 'example.invalid'] as $needle) {
            self::assertStringNotContainsString($needle, $log, 'Leaked into the log: ' . $needle);
        }
    }

    private function send(SendMailIntent $message): RecordingTransport
    {
        $container = self::getContainer();
        MailWorker::settings($container);
        $dispatcher = $container->get(EventDispatcherInterface::class);
        self::assertInstanceOf(EventDispatcherInterface::class, $dispatcher);
        $server = new RecordingTransport([RecordingTransport::ACCEPT], $dispatcher);
        MailWorker::handler($container, $server)($message);
        self::assertSame(MailIntentStatus::Accepted, MailWorker::intent($container, $message)->status());

        return $server;
    }

    private function email(int $index = 0): Email
    {
        $email = self::getMailerMessage($index);
        self::assertInstanceOf(Email::class, $email);

        return $email;
    }
}
