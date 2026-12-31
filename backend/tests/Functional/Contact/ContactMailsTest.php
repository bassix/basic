<?php

declare(strict_types=1);

namespace App\Tests\Functional\Contact;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Contact\Application\ContactAttachmentOwner;
use App\Core\Contact\Application\ContactAttachments;
use App\Core\Contact\Application\ContactRequestReceived;
use App\Core\Contact\Application\PlanContactMails;
use App\Core\Contact\Domain\ContactAttachment;
use App\Core\Mail\Application\MailIntents;
use App\Core\Mail\Application\MailSnapshotStore;
use App\Core\Mail\Application\SendMailIntent;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Shared\Application\AntiSpam\BudgetCheck;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Site\Domain\Operator;
use App\Core\Site\Domain\Settings;
use App\Core\Site\Infrastructure\Persistence\OperatorSeeder;
use App\Tests\Support\ContactRequests;
use App\Tests\Support\FixedClock;
use App\Tests\Support\MailLogoAssertions;
use App\Tests\Support\MailWorker;
use App\Tests\Support\OperatorEdit;
use App\Tests\Support\ProjectRequestFields;
use App\Tests\Support\RecordingTransport;
use App\Tests\Support\SettingsEdit;
use App\Tests\Support\StarterOnlyKernel;
use Doctrine\DBAL\Types\Types;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\Persistence\ManagerRegistry;
use Monolog\Formatter\JsonFormatter;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Bundle\FrameworkBundle\Test\MailerAssertionsTrait;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Messenger\Exception\HandlerFailedException;
use Symfony\Component\Messenger\MessageBusInterface;
use Symfony\Component\Mime\RawMessage;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\EventDispatcher\EventDispatcherInterface;

/**
 * The mails of a contact request end to end (R-31-03, R-31-06, R-95-19, R-95-50 to R-95-53, R-95-60, R-95-61):
 * `POST /api/contact` plans the intents in the request's transaction, the worker renders them from the snapshot.
 */
#[Group('critical')]
final class ContactMailsTest extends ApiTestCase
{
    use MailLogoAssertions;

    use ContactRequests;
    use MailerAssertionsTrait;

    private const array RECIPIENTS = ['canary-contact-recipient@internal.invalid', 'canary-second-recipient@internal.invalid'];

    private const string FROM = 'canary-from@internal.invalid';

    private const string PUBLIC_REPLY = 'canary-public-reply@internal.invalid';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    #[\Override]
    protected function setUp(): void
    {
        ProjectRequestFields::$enabled = true;
    }

    #[\Override]
    protected function tearDown(): void
    {
        ProjectRequestFields::$enabled = false;
        parent::tearDown();
    }

    public function testCorrectedSubmissionStoresChangedAnswersAndIgnoresEquivalentRetries(): void
    {
        $client = $this->client();
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $original = ['company' => 'Acme', 'product' => 'roofs'];
        $retry = ['product' => 'roofs', 'company' => ' Acme ', 'undeclared' => 'ignored'];
        $corrected = ['company' => 'Acme', 'product' => 'facades'];

        foreach ([$original, $retry, $corrected] as $i => $extra) {
            self::assertSame(202, $this->post($client, $this->payload($this->token(), ['extra' => $extra]))->getStatusCode());
            $expected = $i < 2 ? 1 : 2;
            self::assertSame($expected, $this->rowsIn('contact_request'));
            self::assertSame($expected, $this->rowsIn('mail_intent'));
        }
        self::assertEqualsCanonicalizing([$original, $corrected], array_map(static fn (array $row): array => json_decode((string) $row['extra'], true), $this->rows()));
    }

    public function testAValidRequestPlansOneOperatorIntentPerRecipientWithTheSnapshotAndNoConfirmationByDefault(): void
    {
        $client = $this->operatorClient();

        $response = $this->post($client, $this->payload($this->token(), ['locale' => 'de', 'subject' => null]));

        self::assertResponseStatusCodeSame(202);
        $request = $this->rows()[0];
        $intents = $this->intents();
        self::assertSame([['contact-operator', 'operator', self::RECIPIENTS[0]], ['contact-operator', 'operator', self::RECIPIENTS[1]]], array_map(static fn (array $row): array => [$row['occasion'], $row['role'], $row['address']], $intents));
        self::assertSame(2, $this->rowsIn('messenger_messages'), 'One queued delivery per intent, in the same commit.');
        $payload = json_decode((string) $intents[0]['payload'], true);
        self::assertSame($request['id'], $intents[0]['record_id']);
        self::assertSame(['name' => self::CLIENT_NAME, 'email' => self::CLIENT_EMAIL, 'subject' => '', 'message' => self::CLIENT_MESSAGE], $payload['request']['fields']);
        self::assertSame(['de', self::CLIENT_EMAIL, 'Basic Demo', null], [$payload['request']['locale'], $payload['request']['replyTo'], $payload['request']['branding']['siteName'], $payload['request']['branding']['primary']], 'A fresh installation carries no theme colour, so the mail takes the design tokens (#1132, #1143).');
        self::assertSame(['from' => self::FROM, 'bounce' => 'canary-bounce@internal.invalid', 'publicReply' => self::PUBLIC_REPLY], $payload['sender']);
        self::assertSame(2, $payload['request']['branding']['operatorFooter']['version']);
        self::assertSame('Demo Studio GmbH', $payload['request']['branding']['operatorFooter']['lines']['de'][0]);
        self::assertSame('hello@demo-studio.invalid', $payload['request']['branding']['operatorFooter']['contacts']['email']);
        self::assertSame('Alex Demo, Sam Example', $payload['request']['branding']['operatorFooter']['details']['representatives']);
        self::assertSame('DEMO-HRB', $payload['request']['branding']['operatorFooter']['details']['registerNumber']);

        foreach (self::RECIPIENTS as $recipient) {
            self::assertStringNotContainsString($recipient, $response->getContent(false), 'No recipient in the API response (R-95-07).');
        }
    }

    public function testTheWorkerRendersInTheRequestsLocaleToTheOldRecipientsAfterTheSettingsChanged(): void
    {
        $client = $this->operatorClient();
        $message = "Line one\n" . str_repeat('A long message keeps every character. ', 120) . "\nLast line canary-end-8a1b";
        $this->post($client, $this->payload($this->token(), ['locale' => 'de', 'subject' => null, 'message' => $message]));
        self::assertResponseStatusCodeSame(202);

        $em = $this->em();
        $settings = $em->find(Settings::class, 1);
        $operator = $em->find(Operator::class, 1);
        self::assertInstanceOf(Settings::class, $settings);
        self::assertInstanceOf(Operator::class, $operator);
        SettingsEdit::apply($settings, siteName: 'Renamed Site', defaultLocale: 'en');
        OperatorEdit::apply($operator, contactRecipients: ['new-recipient@internal.invalid']);
        OperatorEdit::apply($operator, fromAddress: 'new-from@internal.invalid');
        OperatorEdit::apply($operator, legalName: 'Renamed Operator');
        OperatorEdit::apply($operator, publicEmail: 'new-public@example.org');
        $em->flush();
        $this->deliverAll();

        self::assertEmailCount(2);
        $email = $this->email();
        self::assertSame(self::RECIPIENTS[0], $email['recipient']);
        $this->assertHeaderContains($email['headers'], 'From', self::FROM);
        $this->assertHeaderContains($email['headers'], 'Reply-To', self::CLIENT_EMAIL);
        self::assertSame('Neue Kontaktanfrage – Basic Demo', $email['subject']);
        self::assertStringContainsString($message, $email['text'], 'The complete message, without truncation.');
        self::assertStringContainsString('Demo Studio GmbH', $email['text']);
        self::assertStringContainsString('hello@demo-studio.invalid', $email['text']);
        self::assertStringNotContainsString('Renamed Operator', $email['text']);
        self::assertStringNotContainsString('new-public@example.org', $email['text']);
        self::assertStringContainsString('Name: ' . self::CLIENT_NAME, $email['text']);
        self::assertStringContainsString('E-Mail: ' . self::CLIENT_EMAIL, $email['text']);
        self::assertStringContainsString('Betreff: (kein Betreff)', $email['text']);
        self::assertStringContainsString('canary-end-8a1b', $email['html']);
        self::assertSame(['accepted', 'accepted'], array_column($this->intents(), 'status'));
    }

    #[TestWith([true])]
    #[TestWith([false])]
    public function testItalianContactLocaleIsStoredAndUsedByOperatorAndVisitorMails(bool $active): void
    {
        $client = $this->operatorClient(confirmation: true);
        $this->post($client, $this->payload($this->token(), ['locale' => 'it']));

        self::assertResponseStatusCodeSame(202);
        self::assertSame('it', $this->rows()[0]['locale']);
        $intents = $this->intents();
        self::assertCount(3, $intents);

        foreach ($intents as $intent) {
            $payload = json_decode((string) $intent['payload'], true, flags: JSON_THROW_ON_ERROR);
            self::assertSame('it', $payload['request']['locale']);
        }

        self::getContainer()->get(\App\Core\Shared\Application\ModuleStates::class)->save('contact', $active);
        $this->deliverAll();
        self::assertEmailCount(3);
        $operatorSubject = 'Nuova richiesta di contatto – Basic Demo';
        $visitorSubject = 'Abbiamo ricevuto il Suo messaggio – Basic Demo';
        $messages = [];

        foreach (range(0, 2) as $index) {
            $email = $this->email($index);
            $subject = $email['subject'];
            $text = $email['text'];
            $html = $email['html'];
            self::assertStringContainsString('<html lang="it">', $html);
            self::assertDoesNotMatchRegularExpression('/<[a-z\/!]/i', $text);
            $messages[$subject][] = [$text, $html];
        }

        self::assertCount(2, $messages[$operatorSubject]);
        self::assertCount(1, $messages[$visitorSubject]);

        foreach ($messages[$operatorSubject] as [$text, $html]) {
            self::assertStringContainsString('È arrivata una nuova richiesta tramite il modulo di contatto.', $text);
            self::assertStringContainsString('Nome: ' . self::CLIENT_NAME, $text);
            self::assertStringContainsString('È arrivata una nuova richiesta tramite il modulo di contatto.', $html);
        }

        foreach ($messages[$visitorSubject] as [$text, $html]) {
            self::assertStringContainsString('Grazie per averci scritto.', $text);
            self::assertStringContainsString('Grazie per averci scritto.', $html);
        }
    }

    public function testTheConfirmationIsNeutralGoesOutOncePer24HoursAndARedeliveredEventAddsNothing(): void
    {
        $client = $this->operatorClient(confirmation: true);

        $this->post($client, $this->payload($this->token()));
        self::assertSame(['operator', 'operator', 'visitor'], $this->roles());
        $visitor = $this->intents()[2];
        self::assertSame(self::CLIENT_EMAIL, $visitor['address']);
        self::assertSame([], json_decode((string) $visitor['payload'], true)['request']['fields'], 'No field of the request reaches the confirmation.');

        // The same address in other letter case within 24 hours: record and operator mails, no second confirmation.
        $this->post($client, $this->payload($this->token(), ['email' => strtoupper(self::CLIENT_EMAIL), 'message' => 'A second message from the same address within a day.']));
        self::assertSame(2, $this->rowsIn('contact_request'));
        self::assertSame(['operator', 'operator', 'operator', 'operator', 'visitor'], $this->roles());

        // A redelivered event for the first request creates no second intent (stable IDs, R-31-01).
        $this->redeliverFirstRequest();
        self::assertSame(5, $this->rowsIn('mail_intent'));

        // 24 hours after the first confirmation (the clock is fixed, so the stored instant moves back): a new confirmation.
        $this->connection()->executeStatement('UPDATE mail_intent SET created_at = ? WHERE occasion = ?', [new FixedClock()->now()->modify('-' . PlanContactMails::CONFIRMATION_COOLDOWN . ' seconds'), PlanContactMails::CONFIRMATION], [Types::DATETIME_IMMUTABLE, Types::STRING]);
        $this->post($client, $this->payload($this->token(), ['message' => 'A third message, one day after the first confirmation.']));
        self::assertSame([...array_fill(0, 6, 'operator'), 'visitor', 'visitor'], $this->roles());

        $this->deliverAll();
        $confirmations = array_values(array_filter($this->emails(), static fn (array $email): bool => self::CLIENT_EMAIL === $email['recipient']));
        self::assertCount(2, $confirmations);
        $email = $confirmations[0];
        $this->assertHeaderContains($email['headers'], 'Reply-To', self::PUBLIC_REPLY);
        self::assertSame('We have received your message – Basic Demo', $email['subject']);
        self::assertStringStartsWith("We have received your message\n\nHello,\n\nThank you for your message. We have received it and will get back to you as soon as possible.\n\nThis message was sent automatically.\n\nYou can reply to this message directly.\n\n--\nDemo Studio GmbH\nMeßweg 7\nDemo office\n41542 Dormagen\nNordrhein-Westfalen\nGermany\n\nContact\nE-mail: hello@demo-studio.invalid\nPhone: +49 221 4710142\nMobile: +49 151 5550144\nWhatsApp: +49 151 5550143\nWebsite: https://example.org\n", $email['text'], 'Neutral body followed by the public operator address and contact group.');
        self::assertStringEndsWith('Registered office: Dormagen · Owner: Alex Demo · Authorised representatives: Alex Demo, Sam Example · Register court: Amtsgericht Neuss · Registration number: DEMO-HRB · VAT ID: DEMO-VAT', trim($email['text']), 'Legal particulars follow the contact group and optional configured legal URLs.');
        $whole = $email['bytes'];

        foreach ([self::CLIENT_NAME, self::CLIENT_EMAIL, 'canary-message', 'Question', 'canary-bounce', self::FROM, self::PUBLIC_REPLY, ...self::RECIPIENTS] as $canary) {
            self::assertStringNotContainsString($canary, $email['html'] . $email['text'], $canary);
        }

        foreach (self::RECIPIENTS as $recipient) {
            self::assertStringNotContainsString($recipient, $whole, 'Internal recipients never reach the visitor (R-95-60).');
        }
        self::assertStringNotContainsString('Content-Disposition: attachment', $email['bytes']);
    }

    public function testDeletingTheRequestBeforeTheWorkerRunsCancelsOperatorAndConfirmationMailsAndSendsNothing(): void
    {
        $client = $this->operatorClient(confirmation: true);
        $this->post($client, $this->payload($this->token()));
        self::assertSame(['operator', 'operator', 'visitor'], $this->roles());

        $requests = self::getContainer()->get(\App\Core\Contact\Application\ContactRequests::class);
        $requests->remove($requests->get((string) $this->rows()[0]['id']) ?? self::fail('The request was stored.'));

        foreach ($this->intents() as $intent) {
            self::assertSame(['cancelled', null], [$intent['status'], $intent['payload']], 'A queued mail of a deleted request keeps no content (#897).');
            self::assertStringStartsWith('anonymized:', (string) $intent['address']);
        }
        $worker = MailWorker::handler(self::getContainer(), new RecordingTransport([RecordingTransport::ACCEPT], self::getContainer()->get(EventDispatcherInterface::class)));

        foreach ($this->intents() as $intent) {
            $worker(new SendMailIntent((string) $intent['id']));
        }
        self::assertSame([], $this->emails(), 'A late worker run sends nothing for a deleted source.');
    }

    public function testAReplayAtExactQueueCapacityKeepsConfirmationAndDeliveryRowsUnchanged(): void
    {
        $client = $this->operatorClient(confirmation: true);
        $this->post($client, $this->payload($this->token()));
        $settings = $this->em()->find(Settings::class, 1);
        self::assertInstanceOf(Settings::class, $settings);
        SettingsEdit::apply($settings, budgetQueueMax: 3);
        $this->em()->flush();
        $intents = $this->intents();
        $queueRows = $this->rowsIn('messenger_messages');

        $this->redeliverFirstRequest();

        self::assertSame($intents, $this->intents());
        self::assertSame($queueRows, $this->rowsIn('messenger_messages'));
        self::assertSame(3, $queueRows);

        SettingsEdit::apply($settings, budgetQueueMax: 2);
        $this->em()->flush();
        $this->redeliverFirstRequest();

        self::assertSame($intents, $this->intents());
        self::assertSame($queueRows, $this->rowsIn('messenger_messages'));
    }

    public function testAReplayWithOneNewRecipientUsesOnlyOneAdditionalQueueSlot(): void
    {
        $client = $this->operatorClient();
        $this->post($client, $this->payload($this->token()));
        $operator = $this->em()->find(Operator::class, 1);
        $settings = $this->em()->find(Settings::class, 1);
        self::assertInstanceOf(Operator::class, $operator);
        self::assertInstanceOf(Settings::class, $settings);
        SettingsEdit::apply($settings, budgetQueueMax: 3);
        OperatorEdit::apply($operator, contactRecipients: [...self::RECIPIENTS, 'new-recipient@internal.invalid']);
        $this->em()->flush();
        $original = $this->intents();

        $this->redeliverFirstRequest();

        $intents = $this->intents();
        self::assertSame($original, array_slice($intents, 0, 2));
        self::assertSame('new-recipient@internal.invalid', $intents[2]['address']);
        self::assertSame(3, count($intents));
        self::assertSame(3, $this->rowsIn('messenger_messages'));
    }

    public function testAReplayWithInsufficientCapacityDoesNotPartiallyCreateNewIntentsOrDeliveries(): void
    {
        $client = $this->operatorClient();
        $this->post($client, $this->payload($this->token()));
        $operator = $this->em()->find(Operator::class, 1);
        $settings = $this->em()->find(Settings::class, 1);
        self::assertInstanceOf(Operator::class, $operator);
        self::assertInstanceOf(Settings::class, $settings);
        SettingsEdit::apply($settings, budgetQueueMax: 2);
        OperatorEdit::apply($operator, contactRecipients: [...self::RECIPIENTS, 'new-recipient@internal.invalid']);
        $this->em()->flush();
        $original = $this->intents();
        $queueRows = $this->rowsIn('messenger_messages');

        try {
            $this->redeliverFirstRequest();
            self::fail('A new intent must be rejected when no queue capacity remains.');
        } catch (HandlerFailedException $exception) {
            self::assertInstanceOf(Rejected::class, $exception->getPrevious());
            self::assertSame(Rejection::RateLimited, $exception->getPrevious()->reason);
        }

        self::assertSame($original, $this->intents());
        self::assertSame($queueRows, $this->rowsIn('messenger_messages'));
    }

    public function testAnAllCapsSubjectOrNameIsAnOrdinaryRequestAndReachesTheOperator(): void
    {
        $client = $this->operatorClient();

        // R-95-13 (revised 2026-10-29): name and subject are never judged by case (#297: "QA T-16" vanished in quarantine).
        $this->post($client, $this->payload($this->token(), ['subject' => 'QA T-16']));
        self::assertResponseStatusCodeSame(202);
        $this->post($client, $this->payload($this->token(), ['name' => 'JD', 'email' => 'jd@example.org', 'subject' => 'SEO', 'message' => 'Hello, please send me an offer for SEO.']));
        self::assertResponseStatusCodeSame(202);
        self::assertSame(['new', 'new'], array_column($this->rows(), 'status'));
        $this->deliverAll();

        self::assertEmailCount(4);
        $bodies = array_map(static fn (array $email): string => $email['text'], $this->emails());
        self::assertCount(2, array_filter($bodies, static fn (string $body): bool => str_contains($body, 'Subject: QA T-16')));
        self::assertCount(2, array_filter($bodies, static fn (string $body): bool => str_contains($body, "Name: JD\n") && str_contains($body, 'Subject: SEO')));
    }

    public function testNoIntentForSpamHoneypotTooFastAnInvalidTokenTheRateLimitOrTheQueueBudget(): void
    {
        $client = $this->operatorClient(confirmation: true);
        $now = self::now();
        $cases = [
            'spam'     => $this->payload($this->token(), ['email' => 'spam@example.org', 'message' => 'canary-links https://a.example https://b.example https://c.example']),
            'honeypot' => $this->payload($this->token(), ['hp' => 'filled', 'email' => 'honeypot@example.org']),
            'too fast' => $this->payload(self::forge($now - 1, $now - 1), ['email' => 'fast@example.org']),
            'token'    => $this->payload(self::forge($now - 60, $now - 60, 'comment'), ['email' => 'token@example.org']),
        ];

        foreach ($cases as $case => $payload) {
            $this->post($client, $payload);
            self::assertSame(0, $this->rowsIn('mail_intent'), $case);
        }

        for ($i = 2; $i <= 5; ++$i) {
            $this->post($client, $this->payload($this->token(), ['email' => 'limit' . $i . '@example.org', 'message' => 'canary-links-' . $i . ' https://a.example https://b.example https://c.example']));
        }
        $this->post($client, $this->payload($this->token()));
        self::assertResponseStatusCodeSame(429);
        self::assertSame(0, $this->rowsIn('mail_intent'), 'rate limit');

        $settings = $this->em()->find(Settings::class, 1);
        self::assertInstanceOf(Settings::class, $settings);
        // The queue budget (R-95-18): one queued intent of another record fills it.
        SettingsEdit::apply($settings, budgetQueueMax: 1);
        $this->em()->persist(MailIntent::queue('contact-operator', 'request-1', 'operator', 'office@example.org', [], new FixedClock()->now()));
        $this->em()->flush();
        $this->post($client, $this->payload($this->token(), ['email' => 'budget@example.org']), ['REMOTE_ADDR' => '203.0.113.9']);
        self::assertResponseStatusCodeSame(429);
        self::assertSame(1, $this->rowsIn('mail_intent'), 'queue budget');
    }

    public function testTheWholeSetOfMailsMustFitIntoTheQueueBudgetOrTheRequestIsRefusedAndRolledBack(): void
    {
        $client = $this->operatorClient(confirmation: true);
        $settings = $this->em()->find(Settings::class, 1);
        self::assertInstanceOf(Settings::class, $settings);

        // An empty queue smaller than the set (two recipients and the confirmation): 429, nothing stored.
        SettingsEdit::apply($settings, budgetQueueMax: 2);
        $this->em()->flush();
        $response = $this->post($client, $this->payload($this->token()));
        self::assertResponseStatusCodeSame(429);
        self::assertResponseHeaderSame('retry-after', (string) BudgetCheck::RETRY_AFTER);
        self::assertSame('rate_limited', $response->toArray(false)['code']);
        self::assertSame([0, 0, 0], [$this->rowsIn('contact_request'), $this->rowsIn('mail_intent'), $this->rowsIn('messenger_messages')]);

        // The rolled-back transaction closed the entity manager of this request; the next request gets a fresh one.
        $settings = $this->freshSettings();

        // A partly filled queue: one queued intent of another record and room for two more; three would exceed it.
        SettingsEdit::apply($settings, budgetQueueMax: 3);
        $this->em()->persist(MailIntent::queue('contact-operator', 'request-1', 'operator', 'office@example.org', [], new FixedClock()->now()));
        $this->em()->flush();
        $this->post($client, $this->payload($this->token()));
        self::assertResponseStatusCodeSame(429);
        self::assertSame([0, 1], [$this->rowsIn('contact_request'), $this->rowsIn('mail_intent')]);

        // Without the confirmation the set is two mails and fits exactly.
        $settings = $this->freshSettings();
        SettingsEdit::apply($settings, contactConfirmation: false);
        self::getContainer()->get(\App\Core\Site\Application\SiteRepository::class)->saveSettings($settings);
        $this->post($client, $this->payload($this->token()));
        self::assertResponseStatusCodeSame(202);
        self::assertSame([1, 3], [$this->rowsIn('contact_request'), $this->rowsIn('mail_intent')]);
    }

    public function testCanariesStayEscapedTextTheVisitorIsOnlyReplyToAndNoRecipientReachesTheLog(): void
    {
        $client = $this->operatorClient();
        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);
        $handler->clear();
        $fields = ['name' => '<script>alert(1)</script>', 'subject' => '"><img src=x onerror=alert(1)>', 'message' => "Hello\nBcc: victim@example.invalid\n<b>bold</b> canary-message"];

        $this->post($client, $this->payload($this->token(), $fields));
        $crlf = $this->post($client, $this->payload($this->token(), ['name' => "Eve\r\nBcc: victim@example.invalid", 'email' => 'crlf@example.org']));
        self::assertSame(422, $crlf->getStatusCode());
        self::assertSame(2, $this->rowsIn('mail_intent'), 'The CRLF name is refused before anything is stored.');
        $this->deliverAll();

        $email = $this->email();
        preg_match_all('/^([A-Za-z-]+):/m', $email['headers'], $matches);

        foreach (['From', 'To', 'Subject', 'Reply-To', 'MIME-Version', 'Date', 'Message-ID'] as $required) {
            self::assertContains($required, $matches[1]);
        }
        $this->assertHeaderContains($email['headers'], 'From', self::FROM);
        $this->assertHeaderContains($email['headers'], 'Reply-To', self::CLIENT_EMAIL);
        self::assertSame('New contact request – Basic Demo', $email['subject']);
        self::assertDoesNotMatchRegularExpression('/^(Cc|Bcc):/mi', $email['headers']);
        self::assertStringNotContainsString(self::CLIENT_EMAIL, $this->header($email['headers'], 'To') . $this->header($email['headers'], 'From'));
        self::assertStringContainsString('&lt;script&gt;alert(1)&lt;/script&gt;', $email['html']);
        self::assertStringContainsString('&quot;&gt;&lt;img src=x onerror=alert(1)&gt;', $email['html']);
        self::assertStringContainsString('Bcc: victim@example.invalid<br />', $email['html']);
        self::assertStringContainsString('&lt;b&gt;bold&lt;/b&gt;', $email['html']);
        self::assertStringNotContainsString('<script>', $email['html']);
        self::assertStringContainsString('<script>alert(1)</script>', $email['text'], 'The text part is plaintext.');

        $logged = implode("\n", array_map(new JsonFormatter()->format(...), $handler->getRecords()));
        self::assertNotSame('', $logged);

        foreach ([...self::RECIPIENTS, self::FROM, self::CLIENT_EMAIL, 'canary-message', 'alert(1)'] as $canary) {
            self::assertStringNotContainsString($canary, $logged, $canary);
            self::assertStringNotContainsString(base64_encode($canary), $logged, $canary);
        }
    }

    public function testTypedExtraFieldsReachTheOperatorMailLabelledEscapedAndOutOfTheHeaders(): void
    {
        $client = $this->operatorClient();
        $extra = [
            'company' => '<script>alert("c1")</script> canary-company',
            'phone'   => '  +49 221 4710567 ',
            'product' => 'facades',
            'type'    => 'quote',
            'details' => "Line one\r\nBcc: victim@example.invalid\r\nTo: victim2@example.invalid\n<img src=x onerror=alert(2)> canary-details",
            'to'      => 'undeclared@example.invalid',
        ];

        $this->post($client, $this->payload($this->token(), ['locale' => 'de', 'extra' => $extra]));
        self::assertResponseStatusCodeSame(202);
        self::assertSame('+49 221 4710567', json_decode((string) $this->rows()[0]['extra'], true)['phone'], 'Padding is not stored.');
        $this->deliverAll();

        $email = $this->email();
        self::assertStringContainsString("Firma: <script>alert(\"c1\")</script> canary-company\nTelefon: +49 221 4710567\nProduktgruppe: Fassaden\nRequest type: quote\nProjektdetails: ", $email['text'], 'Labelled by locale; a missing locale falls back to English, a choice shows its option label.');
        self::assertStringContainsString("Projektdetails: Line one\r\nBcc: victim@example.invalid", $email['text']);
        self::assertStringContainsString('&lt;script&gt;alert(&quot;c1&quot;)&lt;/script&gt; canary-company', $email['html']);
        self::assertStringContainsString('&lt;img src=x onerror=alert(2)&gt; canary-details', $email['html']);
        self::assertStringContainsString('Fassaden', $email['html']);
        self::assertStringNotContainsString('<script>', $email['html']);
        self::assertMailLogo($email['html']);
        self::assertStringNotContainsString('undeclared@example.invalid', $email['bytes'], 'An undeclared key is dropped, not mailed.');
        preg_match_all('/^([A-Za-z-]+):/m', $email['headers'], $matches);
        self::assertNotContains('Bcc', $matches[1]);
        self::assertNotContains('Cc', $matches[1]);

        foreach (['victim@example.invalid', 'victim2@example.invalid', 'canary-company', 'canary-details', 'alert('] as $canary) {
            self::assertStringNotContainsString($canary, $email['headers'], 'No extra value in any header.');
        }
        self::assertSame(self::RECIPIENTS[0], $email['recipient']);
        self::assertStringContainsString(self::RECIPIENTS[0], $this->header($email['headers'], 'To'));
        self::assertStringNotContainsString('victim', $this->header($email['headers'], 'To'));
    }

    public function testAnExtraFieldWithLineBreaksOrOutsideItsOptionsIsRefusedAndNothingIsStoredOrMailed(): void
    {
        $client = $this->operatorClient();

        $extra = ['company' => "Acme\r\nBcc: victim@example.invalid", 'phone' => '<b>x</b>', 'product' => 'walls', 'type' => "quote\nBcc: v@example.invalid"];

        $response = $this->post($client, $this->payload($this->token(), ['extra' => $extra]));

        self::assertSame(422, $response->getStatusCode());
        self::assertSame(array_map(static fn (string $name): array => ['field' => 'extra.' . $name, 'code' => 'invalid'], array_keys($extra)), $response->toArray(false)['violations']);
        self::assertStringNotContainsString('victim', $response->getContent(false), 'The refused values are never echoed.');
        self::assertSame([0, 0], [$this->rowsIn('contact_request'), $this->rowsIn('mail_intent')]);
    }

    public function testAttachmentNamesReachTheOperatorEscapedAndAreNeverMailAttachmentsOrHeaders(): void
    {
        $client = $this->operatorClient();
        $token = $this->token();
        $canary = '<img src=x onerror=alert(1)>&"\'ATTACHMENT_CANARY.pdf';
        // The sanitizer has already removed markup from a name; the template must still treat it as text (R-95-53).
        $owner = self::getContainer()->get(ContactAttachmentOwner::class)->of('127.0.0.1', $token['ts0']);
        self::getContainer()->get(ContactAttachments::class)->add(new ContactAttachment(Uuid::v7()->toRfc4122(), hash('sha256', 'secret-token'), $owner, $canary, 'application/pdf', 2048, self::getContainer()->get(Clock::class)->now()));

        $this->post($client, $this->payload($token, ['locale' => 'de', 'attachments' => ['secret-token']]));
        self::assertResponseStatusCodeSame(202);
        $this->deliverAll();

        $email = $this->email();
        self::assertStringContainsString('Anhänge: 1', $email['text']);
        self::assertStringContainsString('- ' . $canary . ' (application/pdf, 2 KB)', $email['text']);
        self::assertStringContainsString('&lt;img src=x onerror=alert(1)&gt;&amp;&quot;&#039;ATTACHMENT_CANARY.pdf', $email['html']);
        self::assertMailLogo($email['html']);
        self::assertStringNotContainsString('ATTACHMENT_CANARY', $email['headers'], 'A name is never part of a header.');
        self::assertStringNotContainsString('ATTACHMENT_CANARY', $email['subject']);
        self::assertDoesNotMatchRegularExpression('/^Content-Disposition:\s*attachment/mi', $email['bytes']);
        self::assertStringNotContainsString('filename=', $email['bytes']);
    }

    /**
     * Only the starter's own test extension is registered, never one of a build-out (#1129).
     *
     * @param array<mixed> $options
     */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new StarterOnlyKernel('test', true);
    }

    private function operatorClient(bool $confirmation = false): Client
    {
        $client = $this->client();
        $client->disableReboot();
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $em = $this->em();
        $operator = $em->find(Operator::class, 1);
        $settings = self::getContainer()->get(\App\Core\Site\Application\SiteRepository::class)->settings();
        self::assertInstanceOf(Operator::class, $operator);
        self::assertInstanceOf(Settings::class, $settings);
        SettingsEdit::apply($settings, contactConfirmation: $confirmation);
        OperatorEdit::apply($operator, contactRecipients: self::RECIPIENTS);
        self::getContainer()->get(\App\Core\Site\Application\SiteRepository::class)->saveSettings($settings);

        return $client;
    }

    private function redeliverFirstRequest(): void
    {
        $bus = self::getContainer()->get('event.bus');
        self::assertInstanceOf(MessageBusInterface::class, $bus);
        $bus->dispatch(new ContactRequestReceived((string) $this->rows()[0]['id']));
    }

    /** @return list<array<string, mixed>> */
    private function intents(): array
    {
        return $this->connection()->fetchAllAssociative('SELECT id, occasion, record_id, role, address, status, payload FROM mail_intent ORDER BY created_at, role, address');
    }

    /** @return list<string> the roles of all intents, sorted (the fixed clock gives every intent the same instant) */
    private function roles(): array
    {
        $roles = array_map(strval(...), array_column($this->intents(), 'role'));
        sort($roles);

        return $roles;
    }

    /** Runs the worker once per queued intent against a recording SMTP server. */
    private function deliverAll(): void
    {
        $container = self::getContainer();
        $dispatcher = $container->get(EventDispatcherInterface::class);
        self::assertInstanceOf(EventDispatcherInterface::class, $dispatcher);
        $worker = MailWorker::handler($container, new RecordingTransport([RecordingTransport::ACCEPT], $dispatcher));

        foreach ($this->intents() as $intent) {
            if ('queued' === $intent['status']) {
                $worker(new SendMailIntent((string) $intent['id']));
            }
        }
    }

    /** @return array{subject:string,html:string,text:string,headers:string,bytes:string,recipient:string} */
    private function email(int $index = 0): array
    {
        $sent = self::getMailerMessage($index);
        self::assertInstanceOf(RawMessage::class, $sent);

        // Tied intents (frozen clock) come back in varying order: the intent is the one the sent mail names (#1134).
        if (1 !== preg_match('/^X-Basic-Intent: (\S+)\r?$/m', $sent->toString(), $named)) {
            self::fail('The sent mail names its intent.');
        }
        $id = $named[1];
        $intent = self::getContainer()->get(MailIntents::class)->get($id);
        self::assertInstanceOf(MailIntent::class, $intent);
        $snapshot = self::getContainer()->get(MailSnapshotStore::class);
        self::assertInstanceOf(MailSnapshotStore::class, $snapshot);
        $bytes = $snapshot->read($intent);
        self::assertSame($bytes, $sent->toString(), 'SMTP received the exact immutable MIME snapshot.');

        return $snapshot->preview($intent) + ['bytes' => $bytes, 'recipient' => $intent->address];
    }

    /** @return list<array{subject:string,html:string,text:string,headers:string,bytes:string,recipient:string}> */
    private function emails(): array
    {
        return array_map($this->email(...), array_keys(self::getMailerMessages()));
    }

    private function assertHeaderContains(string $headers, string $name, string $expected): void
    {
        self::assertStringContainsString($expected, $this->headerValue($headers, $name));
    }

    private function header(string $headers, string $name): string
    {
        return $this->headerValue($headers, $name);
    }

    private function headerValue(string $headers, string $name): string
    {
        $unfolded = preg_replace("/\r\n[ \t]+/", ' ', $headers);
        self::assertIsString($unfolded);
        self::assertSame(1, preg_match('/^' . preg_quote($name, '/') . ': (.*)$/mi', $unfolded, $matches));

        return trim($matches[1] ?? throw new \LogicException('The required MIME header was not captured.'));
    }

    private function freshSettings(): Settings
    {
        $doctrine = self::getContainer()->get('doctrine');
        self::assertInstanceOf(ManagerRegistry::class, $doctrine);
        $doctrine->resetManager();
        $settings = self::getContainer()->get(\App\Core\Site\Application\SiteRepository::class)->settings(true);
        self::assertInstanceOf(Settings::class, $settings);

        return $settings;
    }

    private function em(): EntityManagerInterface
    {
        $em = self::getContainer()->get(EntityManagerInterface::class);
        self::assertInstanceOf(EntityManagerInterface::class, $em);

        return $em;
    }
}
