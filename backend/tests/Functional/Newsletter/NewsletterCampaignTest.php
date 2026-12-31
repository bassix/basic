<?php

declare(strict_types=1);

namespace App\Tests\Functional\Newsletter;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Application\PermissionCatalog;
use App\Core\Identity\Domain\Profile;
use App\Core\Mail\Application\MailAccounts;
use App\Core\Mail\Application\MailIntents;
use App\Core\Mail\Application\MailInternalRecipients;
use App\Core\Mail\Application\MailTestRecipientCatalog;
use App\Core\Mail\Application\SendMailIntent;
use App\Core\Mail\Domain\MailAccount;
use App\Core\Newsletter\Application\CampaignRecipients;
use App\Core\Newsletter\Application\Campaigns;
use App\Core\Newsletter\Application\ConsentRecords;
use App\Core\Newsletter\Application\EraseSubscriber;
use App\Core\Newsletter\Application\NewsletterBudgets;
use App\Core\Newsletter\Application\NewsletterTokens;
use App\Core\Newsletter\Application\PlanCampaignSending;
use App\Core\Newsletter\Application\RunCampaign;
use App\Core\Newsletter\Application\Subscribers;
use App\Core\Newsletter\Domain\ConsentRecord;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Infrastructure\RateLimit\DbalLimiterStorage;
use App\Core\Site\Infrastructure\Persistence\OperatorSeeder;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\CampaignFixtures;
use App\Tests\Support\FixedMailRecipients;
use App\Tests\Support\MailWorker;
use App\Tests\Support\RecordingTransport;
use App\Tests\Support\StaffAccounts;
use Doctrine\ORM\EntityManagerInterface;
use Monolog\Handler\TestHandler;
use Monolog\Logger;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\Messenger\Exception\RecoverableMessageHandlingException;
use Symfony\Component\Messenger\Exception\UnrecoverableMessageHandlingException;
use Symfony\Component\Mime\Email;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * Campaigns (R-30-30 to R-30-33, AK-30-12 to AK-30-14): who may do what, the checks of campaign text, the sandboxed preview, the test
 * send, scheduling with the confirmed count and the unscheduling edit. The sending itself is CampaignSendingTest.
 */
#[Group('critical')]
final class NewsletterCampaignTest extends ApiTestCase
{
    use CampaignFixtures;
    use StaffAccounts;
    use \App\Tests\Support\RecipientRouteMatrix;

    private const string ORIGIN = 'http://localhost';

    private const string FORBIDDEN = '{"type":"about:blank","title":"Forbidden","status":403,"detail":"Access to this resource is not allowed."}';

    private const string ID = '018f0000-0000-7000-8000-000000000000';

    private const string BASE = '/api/admin/newsletter/campaigns';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testIndependentCampaignInspectionDoor(): void
    {
        $this->recipientRouteMatrix('campaign');
    }

    public function testRecipientsPreserveOrdinarySubscriberIdsAndHideInternalAndErasedIdentities(): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        $container = self::getContainer();
        $container->set(MailInternalRecipients::class, new FixedMailRecipients(['user0@example.org']));
        $em = $container->get(EntityManagerInterface::class);
        $campaign = $this->recipientCampaign($em, new \DateTimeImmutable('2026-11-01T12:00:00Z'), 3);
        $em->flush();
        $ids = self::db()->fetchAllKeyValue('SELECT email, id FROM newsletter_subscriber');
        $refs = self::db()->fetchFirstColumn('SELECT ref FROM newsletter_campaign_recipient ORDER BY id');
        $container->get(EraseSubscriber::class)->erase('user1@example.org');
        $actions = ['admin.access', 'newsletter.campaigns.send'];
        $catalog = self::createStub(PermissionCatalog::class);
        $catalog->method('actionsFor')->willReturnCallback(static function () use (&$actions): array { return $actions; });
        $container->set(PermissionCatalog::class, $catalog);
        self::signInAs($client, self::staff('recipient-sender@example.org', profiles: [Profile::Contact]));
        $path = self::BASE . '/' . $campaign->id;

        foreach ([false, true] as $withSubscriberRead) {
            if ($withSubscriberRead) {
                $actions[] = 'newsletter.subscribers.read';
            }
            $recipients = array_column($client->request('GET', $path . '/recipients')->toArray()['items'], null, 'ref');
            self::assertNull($recipients[$refs[0]]['subscriberId']);
            self::assertArrayNotHasKey('address', $recipients[$refs[0]]);
            self::assertNull($recipients[$refs[1]]['subscriberId']);
            self::assertSame($withSubscriberRead ? $ids['user2@example.org'] : null, $recipients[$refs[2]]['subscriberId']);
        }
    }

    /** @return iterable<string, array{Profile, string, string}> */
    public static function refused(): iterable
    {
        $send = [['GET', '/audience'], ['POST', '/schedule'], ['POST', '/pause'], ['POST', '/resume'], ['POST', '/cancel']];
        $write = [['GET', ''], ['GET', '?limit=5&page=2'], ['GET', '/' . self::ID], ['PUT', '/' . self::ID], ['POST', ''], ['POST', '/preview'], ['GET', '/test-recipients'], ['POST', '/' . self::ID . '/duplicate'], ['POST', '/' . self::ID . '/test']];

        foreach ([Profile::Contact, Profile::Editorial] as $profile) {
            foreach (Profile::Contact === $profile ? [...$write, ...array_map(static fn (array $r): array => [$r[0], '/' . self::ID . $r[1]], $send)] : array_map(static fn (array $r): array => [$r[0], '/' . self::ID . $r[1]], $send) as [$method, $path]) {
                yield $profile->name . ' ' . $method . ' ' . $path => [$profile, $method, self::BASE . $path];
            }
        }
    }

    #[DataProvider('refused')]
    public function testEveryRouteAnswers403WithoutDataWhereTheProfileHasNoAction(Profile $profile, string $method, string $path): void
    {
        $client = $this->signedIn($profile);
        $response = 'GET' === $method ? $client->request($method, $path) : $this->send($client, $method, $path, ['name' => 'x', 'locale' => 'en', 'recipients' => ['a@example.org'], 'scheduledAt' => '2099-01-01T10:00:00Z', 'expectedRecipients' => 1]);

        self::assertSame([403, self::FORBIDDEN], [$response->getStatusCode(), $response->getContent(false)]);
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_campaign'));
    }

    public function testEditorialStaffDraftAndPreviewButNeverSeeCountsOrSchedule(): void
    {
        self::subscriber('reader@example.org');
        $editor = $this->signedIn(Profile::Editorial);
        $created = $this->send($editor, 'POST', self::BASE, self::campaignBody());
        $campaign = $created->toArray();

        self::assertSame([201, 'draft'], [$created->getStatusCode(), $campaign['status']]);
        self::assertSame(['en', 'de'], array_keys($campaign['content']));
        self::assertSame(self::getContainer()->getParameter('app.newsletter.require_test'), $campaign['testRequired']);
        self::assertSame([], array_intersect(['counters', 'expectedRecipients', 'scheduledBy'], array_keys($campaign)), 'No recipient count or sending counter for editorial staff.');
        self::assertSame(200, $editor->request('GET', self::BASE)->getStatusCode());
        self::assertSame([], array_intersect(['counters', 'expectedRecipients'], array_keys($editor->request('GET', self::BASE)->toArray()['items'][0])));
        self::assertSame(200, $this->send($editor, 'PUT', self::BASE . '/' . $campaign['id'], ['version' => $campaign['version']] + self::campaignBody('Renamed'))->getStatusCode());
        self::assertSame(403, $this->send($editor, 'POST', self::BASE . '/' . $campaign['id'] . '/schedule', ['scheduledAt' => '2099-01-01T10:00:00Z', 'expectedRecipients' => 1])->getStatusCode());

        $admin = $this->signedIn(Profile::Admin);
        $seen = $admin->request('GET', self::BASE . '/' . $campaign['id'])->toArray();
        self::assertSame(['selected' => 0, 'queued' => 0, 'sending' => 0, 'accepted' => 0, 'failed' => 0, 'suppressed' => 0, 'skipped' => 0, 'unknown' => 0], $seen['counters']);
    }

    public function testCampaignDisplayLimitsKeepAuthorizationAndModuleGates(): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::assertSame(401, $client->request('GET', self::BASE . '?limit=5&page=2')->getStatusCode());
        self::signInAs($client, self::staff('page-admin@example.org'));
        $write = self::getContainer()->get(\App\Core\Newsletter\Application\WriteCampaign::class);

        for ($i = 0; $i < 51; ++$i) {
            $write->create(self::campaignBody('Campaign ' . $i), 'page-admin');
        }
        $default = $client->request('GET', self::BASE)->toArray();
        self::assertSame([25, 51, 3], [\count($default['items']), $default['total'], $default['pages']]);
        $second = $client->request('GET', self::BASE . '?limit=5&page=2')->toArray();
        self::assertSame([5, 51, 2, 11], [\count($second['items']), $second['total'], $second['page'], $second['pages']]);
        self::assertSame(array_column(array_slice($default['items'], 5, 5), 'id'), array_column($second['items'], 'id'));

        foreach ([50, 51] as $limit) {
            $capped = $client->request('GET', self::BASE . '?limit=' . $limit)->toArray();
            self::assertSame([50, 2], [\count($capped['items']), $capped['pages']]);
        }

        foreach (['0', '-1', 'bad', '1.5', 'NaN', '5&limit[]=5'] as $limit) {
            self::assertSame(422, $client->request('GET', self::BASE . '?limit=' . $limit)->getStatusCode());
        }
        self::signInAs($client, self::staff('page-editor@example.org', profiles: [Profile::Editorial]));
        $editor = $client->request('GET', self::BASE . '?limit=5&page=2')->toArray();
        self::assertCount(5, $editor['items']);

        foreach ($editor['items'] as $item) {
            self::assertSame([], array_intersect(['counters', 'expectedRecipients', 'target', 'scheduledBy'], array_keys($item)));
        }
        self::getContainer()->get(\App\Core\Shared\Application\ModuleStates::class)->save('newsletter', false);
        self::assertSame(404, $client->request('GET', self::BASE . '?limit=5&page=2')->getStatusCode());
        self::assertSame([51, 0, 0], [(int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_campaign'), (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_campaign_recipient'), (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent')]);
    }

    /** @return iterable<string, array{array<string, mixed>}> */
    public static function badText(): iterable
    {
        $with = static fn (string $field, string $value): array => ['name' => 'N', 'content' => ['en' => ['subject' => 'S', 'preheader' => '', 'body' => 'B', $field => $value]]];

        yield 'CRLF header injection in the subject' => [$with('subject', "Hello\r\nBcc: evil@example.org")];

        yield 'LF in the subject' => [$with('subject', "Hello\nWorld")];

        yield 'line separator in the preheader' => [$with('preheader', "A\u{2028}B")];

        yield 'placeholder in the preheader' => [$with('preheader', 'Hi {{name}}')];

        yield 'control in the body' => [$with('body', "A\x00B")];

        yield 'subject too long' => [$with('subject', str_repeat('a', 201))];

        yield 'body too long' => [$with('body', str_repeat('a', 100001))];

        yield 'name with a line break' => [['name' => "A\nB", 'content' => []]];

        yield 'no name' => [['name' => '  ', 'content' => []]];
    }

    /** @param array<string, mixed> $body */
    #[DataProvider('badText')]
    public function testBadHeadersAndTextAreRefusedAndNothingIsStored(array $body): void
    {
        $admin = $this->signedIn(Profile::Admin);

        self::assertSame(422, $this->send($admin, 'POST', self::BASE, $body)->getStatusCode());
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_campaign'));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
    }

    public function testSavingACampaignRefusesAnUnreadableDocumentLink(): void
    {
        $admin = $this->signedIn(Profile::Admin);
        $link = '[' . str_repeat('a', 501) . '](media:0190aaaa-0000-7000-8000-0000000000d1)';
        $body = ['name' => 'N', 'content' => ['en' => ['subject' => 'S', 'preheader' => '', 'body' => $link]]];
        $response = $this->send($admin, 'POST', self::BASE, $body);

        self::assertSame(422, $response->getStatusCode());
        self::assertSame([['field' => 'content.en.body', 'code' => 'media_link_invalid']], $response->toArray(false)['violations']);
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_campaign'));
    }

    public function testUnknownPlaceholdersAreStoredUnchangedAndPreviewedLiterally(): void
    {
        $admin = $this->signedIn(Profile::Admin);
        $text = 'Hi {{unsubscribeUrl}} {{subscriber.firstName}} {{ "x"|raw }} {{7*7}} {{"https://unsubscribe.invalid/link"}}';
        $version = ['subject' => $text, 'preheader' => '', 'body' => $text];
        $created = $this->send($admin, 'POST', self::BASE, ['name' => 'Literal', 'content' => ['en' => $version]]);
        self::assertSame(201, $created->getStatusCode());
        $campaign = $created->toArray();
        self::assertSame($version, $campaign['content']['en']);
        $version['subject'] .= '!';
        $version['body'] = str_replace('{{unsubscribeUrl}} ', '', $text);
        $updated = $this->send($admin, 'PUT', self::BASE . '/' . $campaign['id'], ['version' => $campaign['version'], 'name' => 'Literal', 'content' => ['en' => $version]]);
        self::assertSame(200, $updated->getStatusCode());
        self::assertSame($version, $updated->toArray()['content']['en']);
        $preview = $this->send($admin, 'POST', self::BASE . '/preview', ['locale' => 'en'] + $version);
        self::assertSame(200, $preview->getStatusCode());
        self::assertSame($version['subject'], $preview->toArray()['subject']);
        self::assertStringContainsString($version['body'], $preview->toArray()['text']);
        self::assertStringContainsString(htmlspecialchars($version['body'], \ENT_QUOTES|\ENT_SUBSTITUTE, 'UTF-8'), $preview->toArray()['html']);
        self::assertSame($version, $admin->request('GET', self::BASE . '/' . $campaign['id'])->toArray()['content']['en']);
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
    }

    public function testHostileStoredNamesRemainPlainTextThroughSelectionAndTheRealWorker(): void
    {
        $admin = $this->signedIn(Profile::Admin);
        $c = self::getContainer();
        MailWorker::settings($c, 5000);
        $now = $c->get(Clock::class)->now();
        $tokens = new NewsletterTokens('personal-delivery-test-secret', 'https://news.example.com', $c->get(Clock::class), 90);
        $c->set(NewsletterTokens::class, $tokens);
        $account = MailAccount::create('Personal delivery', 'Sender', ['host' => 'smtp.example.test', 'port' => 587, 'encryption' => 'starttls', 'username' => 'smtp', 'password' => null], ['host' => 'imap.example.test', 'port' => 993, 'encryption' => 'tls', 'username' => 'bounce@example.com', 'password' => null], $now, 'admin');
        $account->verifySmtpAtVersion(1, $account->smtpFingerprint());
        $c->get(MailAccounts::class)->save($account);
        $names = ['script@example.org' => '<script>alert(1)</script>', 'headers@example.org' => "Ada\r\nBcc: injected@example.invalid", 'braces@example.org' => '{{name}}'];
        $ids = [];

        foreach ($names as $address => $name) {
            $ids[$address] = self::subscriber($address, name: str_contains($name, "\r") ? null : $name);

            if (str_contains($name, "\r")) {
                // Deliberately corrupt legacy data: the normal writer must continue rejecting these controls.
                self::db()->update('newsletter_subscriber', ['name' => $name], ['id' => $ids[$address]]);
            }
        }
        $subject = 'Hello {{name}}, Hello {{name|reader}},';
        $created = $this->send($admin, 'POST', self::BASE, ['name' => 'Canary delivery', 'content' => ['en' => ['subject' => $subject, 'preheader' => '', 'body' => $subject . "\n\n[Unsubscribe]({{unsubscribeUrl}}) [Preferences]({{preferencesUrl}})"]]])->toArray();
        $campaign = $c->get(Campaigns::class)->byId($created['id']) ?? throw new \LogicException('Missing test campaign.');
        $campaign->markTested($now);
        $c->get(Campaigns::class)->save($campaign);
        $c->get(RunCampaign::class)->schedule($campaign->id, $now, 3, 'admin');
        $plan = $c->get(PlanCampaignSending::class);

        self::assertSame(3, $plan());
        $server = new RecordingTransport([RecordingTransport::ACCEPT], $c->get(\Symfony\Contracts\EventDispatcher\EventDispatcherInterface::class));
        $logs = new TestHandler();
        $logger = new Logger('personal-delivery', [$logs]);
        $worker = MailWorker::handler($c, $server, loggerOverride: $logger);
        $intents = array_map(strval(...), self::db()->fetchFirstColumn('SELECT id FROM mail_intent'));

        foreach ($intents as $intent) {
            $worker(new SendMailIntent($intent));
        }
        self::assertCount(3, $server->accepted);
        $subjects = [];

        foreach ($server->accepted as $mail) {
            self::assertInstanceOf(Email::class, $mail);
            $address = $mail->getTo()[0]->getAddress();
            $name = $names[$address];
            $safeSubject = str_replace(["\r", "\n"], '', 'Hello ' . $name . ', Hello ' . $name . ',');
            self::assertSame($safeSubject, $mail->getSubject());
            $subjects[$address] = $safeSubject;
            self::assertCount(1, $mail->getTo());
            self::assertSame([], $mail->getCc());
            self::assertSame([], $mail->getBcc());
            self::assertFalse($mail->getHeaders()->has('Bcc'));
            self::assertDoesNotMatchRegularExpression('/[\r\n]/', $mail->getSubject());
            $html = (string) $mail->getHtmlBody();
            $text = (string) $mail->getTextBody();
            self::assertStringContainsString(htmlspecialchars($name, \ENT_QUOTES|\ENT_SUBSTITUTE, 'UTF-8'), $html);
            self::assertStringContainsString($name, $text);
            self::assertStringNotContainsString('<script', $html);
            preg_match_all('/href="([^"]*)"/', $html, $links);
            self::assertContains($tokens->unsubscribeUrl($ids[$address]), $links[1]);
            self::assertContains($tokens->preferencesUrl($ids[$address], 'en'), $links[1]);

            foreach ($links[1] as $link) {
                self::assertStringNotContainsString('injected@example.invalid', $link);
                self::assertStringNotContainsString('{{name}}', $link);
                self::assertStringNotContainsString('<script', $link);
            }
        }
        $path = '/api/admin/outbox/' . $campaign->id;
        $outbox = $admin->request('GET', '/api/admin/outbox')->toArray();
        self::assertSame(1, $outbox['total']);
        self::assertSame(3, $outbox['items'][0]['aggregate']['accepted']);
        $seen = [];

        foreach (range(1, 3) as $page) {
            $response = $admin->request('GET', $path . '/recipients?limit=1&page=' . $page);
            self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
            $rows = $response->toArray();
            self::assertSame([3, $page, 3], [$rows['total'], $rows['page'], $rows['pages']]);
            self::assertCount(1, $rows['items']);
            $row = $rows['items'][0];
            self::assertArrayHasKey($row['address'], $names);
            self::assertSame($names[$row['address']], $row['name'], 'The shared recipient dialog returns the stored name as plain text.');
            $seen[] = $row['address'];
        }
        self::assertEqualsCanonicalizing(array_keys($names), $seen);
        // Campaigns currently retain subjects and aggregate archive outcomes, not MIME bodies or preview snapshots.
        self::assertSame(3, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_archive'));
        self::db()->executeStatement("UPDATE newsletter_subscriber SET name = 'Later name'");
        self::db()->update('newsletter_campaign', ['content' => json_encode(['en' => ['subject' => 'Later subject', 'preheader' => '', 'body' => 'Later body']], \JSON_THROW_ON_ERROR)], ['id' => $campaign->id]);
        $c->get(EntityManagerInterface::class)->clear();

        foreach ($intents as $id) {
            $intent = $c->get(MailIntents::class)->get($id) ?? throw new \LogicException('Missing delivered intent.');
            self::assertSame($subjects[$intent->address], $intent->subject());
            self::assertNull($intent->snapshotPath());
            self::assertNull($intent->payload());
        }

        foreach ([Profile::Contact, Profile::Editorial] as $profile) {
            $staff = $this->signedIn($profile);
            $denied = $staff->request('GET', $path . '/recipients?limit=1');
            self::assertSame(403, $denied->getStatusCode());
            self::assertStringNotContainsString('script@example.org', $denied->getContent(false));
            self::assertStringContainsString('no-store', $denied->getHeaders(false)['cache-control'][0]);
        }

        foreach ($names as $name) {
            $log = self::getContainer()->getParameter('kernel.logs_dir') . '/test.log';
            $records = json_encode($logs->getRecords(), \JSON_THROW_ON_ERROR) . (is_file($log) ? (string) file_get_contents($log) : '');

            foreach ([$name, trim(json_encode($name, \JSON_THROW_ON_ERROR), '"'), base64_encode($name), strrev($name)] as $canary) {
                self::assertStringNotContainsString($canary, $records);
            }
        }
    }

    public function testInvalidEncodingIsRefusedWithoutCampaignOrMailIntent(): void
    {
        $admin = $this->signedIn(Profile::Admin);
        $response = $admin->request('POST', self::BASE, ['headers' => ['Origin' => self::ORIGIN, 'Content-Type' => 'application/json'], 'body' => "{\"name\":\"N\",\"content\":{\"en\":{\"subject\":\"\xC3\x28\",\"body\":\"B\"}}}"]);
        self::assertSame(400, $response->getStatusCode());
        self::assertSame([0, 0], [(int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_campaign'), (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent')]);
    }

    public function testAnUnknownLanguageAnUnknownMemberAndAStaleVersionAreRefused(): void
    {
        $admin = $this->signedIn(Profile::Admin);

        self::assertSame(422, $this->send($admin, 'POST', self::BASE, ['name' => 'N', 'content' => ['xx' => ['subject' => 'S', 'body' => 'B']]])->getStatusCode());
        self::assertSame(422, $this->send($admin, 'POST', self::BASE, ['name' => 'N', 'content' => [], 'status' => 'sent'])->getStatusCode());
        $campaign = $this->send($admin, 'POST', self::BASE, self::campaignBody())->toArray();
        $stale = $this->send($admin, 'PUT', self::BASE . '/' . $campaign['id'], ['version' => $campaign['version'] + 5] + self::campaignBody());
        self::assertSame([409, 'version_conflict', $campaign['version']], [$stale->getStatusCode(), $stale->toArray(false)['code'], $stale->toArray(false)['currentVersion']]);
        self::assertSame(404, $admin->request('GET', self::BASE . '/' . self::ID)->getStatusCode());
    }

    public function testThePreviewNeutralisesHtmlLinksAndScriptsAndShowsTheTestLink(): void
    {
        $admin = $this->signedIn(Profile::Admin);
        $body = "<script>alert(1)</script>\n\n<img src=x onerror=alert(2)>\n\n[js](javascript:alert(3)) [plain](http://insecure.example/a) [data](data:text/html;base64,AAAA) [site](/about) [ok](https://example.com/ok)\n\n<div style=\"x\" onclick=\"alert(4)\">raw</div>\n\n[Unsubscribe]({{unsubscribeUrl}})";
        $response = $this->send($admin, 'POST', self::BASE . '/preview', ['locale' => 'en', 'subject' => 'Autumn', 'preheader' => 'Hidden line', 'body' => $body]);
        $preview = $response->toArray();
        $html = $preview['html'];

        self::assertSame(200, $response->getStatusCode());

        foreach (['<script', 'alert(', 'onerror', 'onclick', 'javascript:', 'http://insecure', 'data:text', '<img', 'unsubscribe.invalid'] as $canary) {
            self::assertStringNotContainsString($canary, $html, $canary);
            self::assertStringNotContainsString($canary, $preview['text'], $canary);
        }
        self::assertStringContainsString('href="https://example.com/ok"', $html);
        self::assertStringContainsString('href="http://localhost/about"', $html, 'A site path becomes an absolute link.');
        self::assertStringContainsString('/newsletter/unsubscribe/test', $html, 'The preview carries the test link, never a real token.');
        self::assertStringContainsString('Hidden line', $html);
        self::assertSame('Autumn', $preview['subject'], 'The preview names the subject subscribers receive, without the test mark.');
        self::assertStringContainsString('ok (https://example.com/ok)', $preview['text']);
        self::assertSame(422, $this->send($admin, 'POST', self::BASE . '/preview', ['locale' => 'en', 'subject' => "A\r\nB", 'preheader' => '', 'body' => 'x'])->getStatusCode());
        self::assertSame(422, $this->send($admin, 'POST', self::BASE . '/preview', ['locale' => 'xx', 'subject' => 'A', 'preheader' => '', 'body' => 'x'])->getStatusCode());
    }

    public function testSyntheticVariantsRenderUnsavedPreviewsAndSavedInternalTestsWithoutSubscriberNames(): void
    {
        $admin = $this->signedIn(Profile::Admin);
        $admin->getKernelBrowser()->disableReboot();
        $c = self::getContainer();
        $subscribers = self::createMock(Subscribers::class);
        $subscribers->expects(self::never())->method('byId');
        $subscribers->expects(self::never())->method('byEmail');
        $c->set(Subscribers::class, $subscribers);
        $recipients = self::createMock(CampaignRecipients::class);
        $recipients->expects(self::never())->method('byRef');
        $c->set(CampaignRecipients::class, $recipients);
        $catalog = new FixedMailRecipients(['operator@example.org']);
        $c->set(MailTestRecipientCatalog::class, $catalog);
        $c->set(NewsletterTokens::class, new NewsletterTokens('synthetic-test-secret', 'https://news.example.com', $c->get(Clock::class), 90));
        $subject = 'Hello {{name}}, Hello {{name|reader}},';
        $version = ['subject' => $subject, 'preheader' => 'A preview line', 'body' => $subject . "\n\n[Leave]({{unsubscribeUrl}}) [Choose]({{preferencesUrl}})"];

        foreach (['sample' => 'Hello Ada Lovelace, Hello Ada Lovelace,', 'none' => 'Hello, Hello reader,', 'default' => 'Hello Ada Lovelace, Hello Ada Lovelace,'] as $variant => $greeting) {
            $selector = 'default' === $variant ? [] : ['nameVariant' => $variant];
            $response = $this->send($admin, 'POST', self::BASE . '/preview', ['locale' => 'en'] + $selector + $version);
            self::assertSame(200, $response->getStatusCode(), $response->getContent(false));
            self::assertStringContainsString('no-store', $response->getHeaders()['cache-control'][0]);
            $preview = $response->toArray();
            self::assertSame($greeting, $preview['subject']);

            foreach (['html', 'text'] as $part) {
                self::assertStringContainsString($greeting, $preview[$part]);
                self::assertStringContainsString('/newsletter/unsubscribe/test', $preview[$part]);
                self::assertStringContainsString('/en/newsletter/preferences/test', $preview[$part]);
                self::assertStringNotContainsString('{{name', $preview[$part]);
            }
        }
        self::assertSame([0, 0], [(int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_campaign'), (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent')]);
        $campaign = $this->send($admin, 'POST', self::BASE, ['name' => 'Synthetic', 'content' => ['en' => $version]])->toArray();
        $url = self::BASE . '/' . $campaign['id'];
        $server = new RecordingTransport([RecordingTransport::ACCEPT], $c->get(\Symfony\Contracts\EventDispatcher\EventDispatcherInterface::class));
        $worker = MailWorker::handler($c, $server);

        foreach (['sample', 'none', 'default'] as $index => $variant) {
            $selector = 'default' === $variant ? [] : ['nameVariant' => $variant];
            $before = $admin->request('GET', $url)->toArray();
            $preview = $this->send($admin, 'POST', self::BASE . '/preview', ['locale' => 'en'] + $selector + $version)->toArray();
            $unsaved = array_replace($version, ['body' => 'Unsaved ' . $subject]);
            $draftPreview = $this->send($admin, 'POST', self::BASE . '/preview', ['locale' => 'en'] + $selector + $unsaved)->toArray();
            self::assertStringContainsString('Unsaved', $draftPreview['text']);
            self::assertSame($before, $admin->request('GET', $url)->toArray(), 'Preview never writes campaign text or tested-version bookkeeping.');
            self::assertSame($index, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
            $tested = $this->send($admin, 'POST', $url . '/test', ['locale' => 'en', 'recipients' => ['operator@example.org']] + $selector);
            self::assertSame([200, 1, true, $campaign['content'], ['state' => 'queued', 'reason' => null]], [$tested->getStatusCode(), $tested->toArray()['queued'], $tested->toArray()['tested'], $tested->toArray()['content'], $tested->toArray()['testMail']]);
            $id = self::db()->fetchOne("SELECT id FROM mail_intent WHERE status = 'queued'");
            self::assertIsString($id);
            $worker(new SendMailIntent($id));
            self::assertCount($index + 1, $server->accepted);
            self::assertSame(['state' => 'accepted', 'reason' => null], $admin->request('GET', $url)->toArray()['testMail'], 'Issue 1796: the campaign tells what became of its last test mail.');
            $mail = $server->accepted[$index];
            self::assertInstanceOf(Email::class, $mail);
            self::assertSame('[Test] ' . $preview['subject'], $mail->getSubject());
            self::assertSame($preview['html'], $mail->getHtmlBody());
            self::assertSame(rtrim($preview['text'], "\r\n"), $mail->getTextBody());
            self::assertSame('operator@example.org', $mail->getTo()[0]->getAddress());
            self::assertSame([], $mail->getBcc());
        }
        $this->send($admin, 'POST', $url . '/test', ['locale' => 'en', 'recipients' => ['operator@example.org']]);
        $refused = self::db()->fetchOne("SELECT id FROM mail_intent WHERE status = 'queued'");
        self::assertIsString($refused);
        $refuse = MailWorker::handler($c, new RecordingTransport([RecordingTransport::REJECT]));

        foreach (['queued', 'queued', 'failed'] as $state) {
            try {
                $refuse(new SendMailIntent($refused));
            } catch (RecoverableMessageHandlingException|UnrecoverableMessageHandlingException) {
            }
            // the fixed clock puts every test of this run into one send; the refused mail decides its state
            self::assertSame(['state' => $state, 'reason' => 'failed' === $state ? 'smtp_550' : null], $admin->request('GET', $url)->toArray()['testMail']);
        }
    }

    public function testInvalidSyntheticSelectorsAndExtraFieldsQueueNothingAndNeverMarkTested(): void
    {
        $admin = $this->signedIn(Profile::Admin);
        $campaign = $this->send($admin, 'POST', self::BASE, self::campaignBody())->toArray();
        $url = self::BASE . '/' . $campaign['id'];
        $invalid = array_map(static fn (mixed $value): array => ['nameVariant' => $value], [null, true, 0, [], new \stdClass(), '', 'Ada Lovelace', 'SAMPLE']);

        foreach ([...$invalid, ['name' => 'canary-private-name'], ['subscriberId' => self::ID]] as $fields) {
            foreach ([['/preview', ['locale' => 'en', 'subject' => 'Hello {{name}}', 'preheader' => '', 'body' => 'Hello {{name}}']], ['/' . $campaign['id'] . '/test', ['locale' => 'en', 'recipients' => ['operator@example.org']]]] as [$path, $input]) {
                $response = $this->send($admin, 'POST', self::BASE . $path, $input + $fields);
                self::assertSame([422, 'invalid_request'], [$response->getStatusCode(), $response->toArray(false)['code']]);
                self::assertStringNotContainsString('canary-private-name', $response->getContent(false));
                self::assertStringContainsString('no-store', $response->getHeaders(false)['cache-control'][0]);
                self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
            }
        }
        self::assertSame($campaign, $admin->request('GET', $url)->toArray());
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_campaign'));
    }

    public function testSchedulingNeedsATestTheConfirmedCountAndAnEditUnschedules(): void
    {
        foreach (['a@example.org', 'b@example.org', 'c@example.org'] as $email) {
            self::subscriber($email);
        }
        self::subscriber('later@example.org', status: 'pending');
        self::subscriber('gone@example.org', status: 'unsubscribed');
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $admin = $this->signedIn(Profile::Admin);
        $campaign = $this->send($admin, 'POST', self::BASE, self::campaignBody())->toArray();
        $url = self::BASE . '/' . $campaign['id'];
        $tomorrow = self::getContainer()->get(Clock::class)->now()->modify('+1 day')->setTimezone(new \DateTimeZone('Europe/Berlin'))->format(\DATE_ATOM);

        $untested = $this->send($admin, 'POST', $url . '/schedule', ['scheduledAt' => $tomorrow, 'expectedRecipients' => 3]);
        self::assertSame([409, 'test_required'], [$untested->getStatusCode(), $untested->toArray(false)['violations'][0]['code']]);

        $recipients = $admin->request('GET', self::BASE . '/test-recipients')->toArray()['recipients'];
        self::assertNotEmpty($recipients);
        $tested = $this->send($admin, 'POST', $url . '/test', ['locale' => 'de', 'recipients' => [$recipients[0], $recipients[0]]]);
        self::assertSame([200, 1, true], [$tested->getStatusCode(), $tested->toArray()['queued'], $tested->toArray()['tested']]);
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
        $queuedTest = self::db()->fetchAssociative("SELECT occasion, role, LOWER(address) AS address FROM mail_intent WHERE occasion = 'newsletter'");
        self::assertSame(['occasion' => 'newsletter', 'role' => 'admin-test', 'address' => strtolower($recipients[0])], $queuedTest);
        self::assertSame(422, $this->send($admin, 'POST', $url . '/test', ['locale' => 'en', 'recipients' => ['a@example.org']])->getStatusCode(), 'A subscriber is never a test recipient.');

        self::assertSame(['recipients' => 3, 'fallback' => 0, 'perHour' => 15, 'estimatedMinutes' => 12, 'languages' => ['en' => 3]], $admin->request('GET', $url . '/audience')->toArray());
        $wrong = $this->send($admin, 'POST', $url . '/schedule', ['scheduledAt' => $tomorrow, 'expectedRecipients' => 4]);
        self::assertSame([409, 'count_changed', '3'], [$wrong->getStatusCode(), $wrong->toArray(false)['violations'][0]['code'], $wrong->toArray(false)['violations'][0]['actual']]);
        self::assertSame(422, $this->send($admin, 'POST', $url . '/schedule', ['scheduledAt' => '2001-01-01T10:00:00Z', 'expectedRecipients' => 3])->getStatusCode(), 'A start time in the past is refused.');
        self::assertSame(422, $this->send($admin, 'POST', $url . '/schedule', ['scheduledAt' => 'tomorrow', 'expectedRecipients' => 3])->getStatusCode());

        $scheduled = $this->send($admin, 'POST', $url . '/schedule', ['scheduledAt' => $tomorrow, 'expectedRecipients' => 3])->toArray();
        self::assertSame(['scheduled', 3], [$scheduled['status'], $scheduled['expectedRecipients']]);
        self::assertSame(409, $this->send($admin, 'POST', $url . '/pause')->getStatusCode(), 'Only a sending campaign pauses.');

        // AK-30-13: editing a scheduled campaign unschedules it; the new text needs a new test.
        $edited = $this->send($admin, 'PUT', $url, ['version' => $scheduled['version']] + self::campaignBody('Autumn news, second try'))->toArray();
        self::assertSame(['draft', null, 0, false], [$edited['status'], $edited['scheduledAt'], $edited['expectedRecipients'], $edited['tested']]);
        self::assertSame(409, $this->send($admin, 'POST', $url . '/schedule', ['scheduledAt' => $tomorrow, 'expectedRecipients' => 3])->getStatusCode());

        $copy = $this->send($admin, 'POST', $url . '/duplicate')->toArray();
        self::assertSame(['draft', 'Autumn news, second try (copy)'], [$copy['status'], $copy['name']]);
        self::assertSame(409, $this->send($admin, 'POST', $url . '/cancel')->getStatusCode(), 'A draft is not cancelled, it is edited.');
    }

    public function testFrontendSchedulePayloadAfterATestReportsInvalidDatesAndIncompleteVersions(): void
    {
        self::subscriber('schedule@example.org');
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $admin = $this->signedIn(Profile::Admin);
        $body = self::campaignBody();
        $body['content']['de']['subject'] = '';
        $campaign = $this->send($admin, 'POST', self::BASE, $body)->toArray();
        $url = self::BASE . '/' . $campaign['id'];
        $recipients = $admin->request('GET', self::BASE . '/test-recipients')->toArray()['recipients'];
        self::assertSame(200, $this->send($admin, 'POST', $url . '/test', ['locale' => 'en', 'recipients' => [$recipients[0]]])->getStatusCode());
        $incomplete = $this->send($admin, 'POST', $url . '/schedule', ['scheduledAt' => '2099-12-01T09:30:25+01:00', 'expectedRecipients' => 1]);
        self::assertSame([422, [['field' => 'content.de.subject', 'code' => 'required']]], [$incomplete->getStatusCode(), $incomplete->toArray(false)['violations']]);

        foreach (['2099-13-01T09:30:00+01:00', '2099-02-30T09:30:00+01:00', 'tomorrow'] as $at) {
            $invalid = $this->send($admin, 'POST', $url . '/schedule', ['scheduledAt' => $at, 'expectedRecipients' => 1]);
            self::assertSame([422, [['field' => 'scheduledAt', 'code' => 'invalid']]], [$invalid->getStatusCode(), $invalid->toArray(false)['violations'] ?? []]);
        }
        $edited = $this->send($admin, 'PUT', $url, ['version' => $campaign['version'] + 1] + self::campaignBody())->toArray();
        self::assertSame('draft', $edited['status']);
        self::assertSame(200, $this->send($admin, 'POST', $url . '/test', ['locale' => 'en', 'recipients' => [$recipients[0]]])->getStatusCode());
        $past = $this->send($admin, 'POST', $url . '/schedule', ['scheduledAt' => '2001-12-01T09:30:00+01:00', 'expectedRecipients' => 1]);
        self::assertSame([422, 'past'], [$past->getStatusCode(), $past->toArray(false)['violations'][0]['code']]);
        self::assertSame(1, $admin->request('GET', $url . '/audience')->toArray()['recipients']);
        $scheduled = $this->send($admin, 'POST', $url . '/schedule', ['scheduledAt' => '2099-12-01T09:30:25+01:00', 'expectedRecipients' => 1])->toArray();
        self::assertSame(['scheduled', '2099-12-01T08:30:25+00:00'], [$scheduled['status'], $scheduled['scheduledAt']]);
    }

    public function testDemoSubscribersCannotReceiveTestsEvenWhenConfiguredAsInternalRecipients(): void
    {
        $admin = $this->signedIn(Profile::Admin);
        $admin->getKernelBrowser()->disableReboot();
        $demo = self::subscriber('demo-reader@example.invalid');
        $now = self::getContainer()->get(Clock::class)->now();
        self::getContainer()->get(ConsentRecords::class)->add(new ConsentRecord(Uuid::v7()->toRfc4122(), $demo, ConsentRecord::PURPOSE_NEWSLETTER, ConsentRecord::IMPORTED, 'v1', 'en', ConsentRecord::SOURCE_DEMO, $now));
        $catalog = new FixedMailRecipients(['DEMO-READER@example.invalid', 'operator@example.org']);
        self::getContainer()->set(MailTestRecipientCatalog::class, $catalog);
        $campaign = $this->send($admin, 'POST', self::BASE, self::campaignBody())->toArray();
        self::assertSame(['operator@example.org'], $admin->request('GET', self::BASE . '/test-recipients')->toArray()['recipients']);
        $url = self::BASE . '/' . $campaign['id'] . '/test';

        foreach ([['demo-reader@example.invalid'], ['operator@example.org', 'DEMO-READER@example.invalid']] as $recipients) {
            self::assertSame(422, $this->send($admin, 'POST', $url, ['locale' => 'en', 'recipients' => $recipients])->getStatusCode());
            self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
        }
        self::assertSame(200, $this->send($admin, 'POST', $url, ['locale' => 'en', 'recipients' => ['operator@example.org']])->getStatusCode());
        self::assertSame(['operator@example.org'], self::db()->fetchFirstColumn('SELECT address FROM mail_intent'));
    }

    public function testOneRequestQueuesOneMailPerChosenRecipientAndTheBudgetQueuesNothing(): void
    {
        $admin = $this->signedIn(Profile::Admin);
        $catalog = new FixedMailRecipients(['one@example.org', 'two@example.org']);
        self::getContainer()->set(MailTestRecipientCatalog::class, $catalog);
        $admin->getKernelBrowser()->disableReboot();
        $campaign = $this->send($admin, 'POST', self::BASE, self::campaignBody())->toArray();
        $url = self::BASE . '/' . $campaign['id'] . '/test';

        foreach ([['one@example.org'], ['one@example.org', 'two@example.org']] as $addresses) {
            $before = (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent');
            $response = $this->send($admin, 'POST', $url, ['locale' => 'en', 'recipients' => $addresses]);
            self::assertSame([200, \count($addresses), \count($addresses)], [$response->getStatusCode(), $response->toArray()['queued'], (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent') - $before]);
        }
        // Isolate the real operator limit from the smaller site limit, without changing either configuration.
        $budgets = self::getContainer()->get(NewsletterBudgets::class);
        $operator = self::getContainer()->get('security.helper')->getUser();
        self::assertNotNull($operator);
        $storage = self::getContainer()->get(DbalLimiterStorage::class);

        for ($i = 3; $i < 20; ++$i) {
            $storage->delete('newsletter_test_site-all');
            $budgets->admitTest($operator->getUserIdentifier(), 1);
        }
        $storage->delete('newsletter_test_site-all');
        $before = (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent');
        $limited = $this->send($admin, 'POST', $url, ['locale' => 'en', 'recipients' => ['one@example.org']]);
        self::assertSame([429, 'rate_limited', $before], [$limited->getStatusCode(), $limited->toArray(false)['code'], (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent')]);
    }

    private function signedIn(Profile $profile): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::signInAs($client, self::staff('staff-' . $profile->name . '@example.org', profiles: [$profile]));

        return $client;
    }

    /** @param array<string, mixed> $body */
    private function send(Client $client, string $method, string $path, array $body = []): ResponseInterface
    {
        return $client->request($method, $path, ['headers' => ['Origin' => self::ORIGIN, 'Content-Type' => 'application/json'], 'body' => [] === $body ? '{}' : json_encode($body, \JSON_THROW_ON_ERROR)]);
    }
}
