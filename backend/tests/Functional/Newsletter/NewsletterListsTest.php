<?php

declare(strict_types=1);

namespace App\Tests\Functional\Newsletter;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Domain\Profile;
use App\Core\Mail\Application\BulkMailHolds;
use App\Core\Mail\Application\MailAccounts;
use App\Core\Mail\Application\MailCredentialVault;
use App\Core\Mail\Application\MailRoutePolicy;
use App\Core\Mail\Application\SeedSinkMailAccount;
use App\Core\Mail\Application\SmtpConnectionVerifier;
use App\Core\Mail\Application\VerifyMailAccountSmtp;
use App\Core\Mail\Domain\MailAccount;
use App\Core\Newsletter\Application\CampaignAudience;
use App\Core\Newsletter\Application\CampaignTarget;
use App\Core\Newsletter\Application\ConsentRecords;
use App\Core\Newsletter\Application\ImportSubscribers;
use App\Core\Newsletter\Application\ListConsent;
use App\Core\Newsletter\Application\NewsletterLists;
use App\Core\Newsletter\Application\NewsletterTokens;
use App\Core\Newsletter\Application\Subscribers;
use App\Core\Newsletter\Domain\ConsentRecord;
use App\Core\Newsletter\Domain\NewsletterList;
use App\Core\Newsletter\Infrastructure\Persistence\DefaultNewsletterListSeeder;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Application\NewsletterAvailability;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\CampaignFixtures;
use App\Tests\Support\MutableClock;
use App\Tests\Support\NewsletterSignups;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * Lists, segments, memberships and the manual actions of the Lists tab (R-30-20, R-30-21, R-30-25, R-30-26, AK-30-09) and the
 * preference centre (R-30-16, AK-30-06): who may reach them, the criteria a segment can hold, memberships in the import and export,
 * a person added by hand, a manual block, and the person's own changes through a token.
 */
#[Group('critical')]
final class NewsletterListsTest extends ApiTestCase
{
    use CampaignFixtures;
    use NewsletterSignups, StaffAccounts {
        StaffAccounts::db insteadof NewsletterSignups;
    }

    private const string ORIGIN = 'http://localhost';

    private const string FORBIDDEN = '{"type":"about:blank","title":"Forbidden","status":403,"detail":"Access to this resource is not allowed."}';

    private const string ID = '018f0000-0000-7000-8000-000000000000';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    /** @return iterable<string, array{bool}> */
    public static function starterModuleStates(): iterable
    {
        yield 'active by default' => [true];

        yield 'switched off' => [false];
    }

    #[DataProvider('starterModuleStates')]
    public function testStarterDefaultsAreSeededIndependentlyOfTheModuleGate(bool $active): void
    {
        $client = $this->signedIn(Profile::Admin);
        $client->disableReboot();
        $container = self::getContainer();
        self::assertNull($container->get(ModuleStates::class)->active('newsletter'));
        self::assertTrue($container->get(ModuleGate::class)->isActive('newsletter'));

        if (!$active) {
            $container->get(ModuleStates::class)->save('newsletter', false);
            self::assertSame('module_off', $client->request('GET', '/api/admin/mail-account')->toArray()['runtime']['newsletterBlockedReason']);
        }
        $container->get(DefaultNewsletterListSeeder::class)->seed();
        $accounts = $container->get(MailAccounts::class);
        $route = MailRoutePolicy::fromEnvironment(['DOCKER_MODE' => 'dev', 'MAIL_SINK_DSN' => 'smtp://mailer:1025']);
        $verifier = self::createMock(SmtpConnectionVerifier::class);
        $verifier->expects(self::once())->method('verify')->with('mailer', 1025, 'none', '', '')->willReturn(['stages' => [], 'errorCode' => null]);
        $vault = $container->get(MailCredentialVault::class);
        new SeedSinkMailAccount($accounts, new VerifyMailAccountSmtp($accounts, $vault, $verifier, $route), $route, $container->get(Clock::class), $vault, 'smtp://mailer:1025')->seed();
        $account = $accounts->current();
        self::assertInstanceOf(MailAccount::class, $account);
        self::assertTrue($account->smtpReady());
        self::assertSame(['newsletter'], array_map(static fn (NewsletterList $list): string => $list->key(), $container->get(NewsletterLists::class)->all()));
        self::assertSame($active ? null : 'module_off', $client->request('GET', '/api/admin/mail-account')->toArray()['runtime']['newsletterBlockedReason']);
        $response = $client->request('GET', '/api/newsletter/lists');
        self::assertSame($active ? 200 : 404, $response->getStatusCode());

        if (!$active) {
            self::assertArrayNotHasKey('lists', $response->toArray(false));
            self::assertSame(404, $this->signup($client, ['email' => 'blocked@example.org'])->getStatusCode());
            self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_subscriber'));
            self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'));
            $container->get(ModuleStates::class)->save('newsletter', true);
            $response = $client->request('GET', '/api/newsletter/lists');
        }
        self::assertSame(200, $response->getStatusCode());
        self::assertTrue($response->toArray()['available']);
        self::assertSame(['newsletter'], array_column($response->toArray()['lists'], 'key'));
    }

    /** @return iterable<string, array{Profile, string, string}> */
    public static function foreignProfiles(): iterable
    {
        foreach ([Profile::Editorial, Profile::Contact] as $profile) {
            foreach ([
                ['GET', '/api/admin/newsletter/lists'], ['POST', '/api/admin/newsletter/lists'], ['PUT', '/api/admin/newsletter/lists/' . self::ID], ['DELETE', '/api/admin/newsletter/lists/' . self::ID],
                ['POST', '/api/admin/newsletter/segments'], ['PUT', '/api/admin/newsletter/segments/' . self::ID], ['DELETE', '/api/admin/newsletter/segments/' . self::ID],
                ['POST', '/api/admin/newsletter/subscribers'], ['PUT', '/api/admin/newsletter/subscribers/' . self::ID . '/lists'], ['POST', '/api/admin/newsletter/subscribers/' . self::ID . '/block'],
                ['GET', '/api/admin/newsletter/subscribers?list=' . self::ID],
            ] as [$method, $path]) {
                yield $profile->name . ' ' . $method . ' ' . $path => [$profile, $method, $path];
            }
        }

        foreach ([['GET', '/api/admin/newsletter/campaigns/' . self::ID . '/recipients'], ['POST', '/api/admin/newsletter/campaigns/' . self::ID . '/retry']] as [$method, $path]) {
            yield Profile::Editorial->name . ' ' . $method . ' ' . $path => [Profile::Editorial, $method, $path];
        }
    }

    #[DataProvider('foreignProfiles')]
    public function testEditorialStaffAndContactServiceGetA403WithoutData(Profile $profile, string $method, string $path): void
    {
        $this->seed();
        $person = self::subscriber('canary-subscriber@example.org');
        $client = $this->signedIn($profile);
        $response = 'GET' === $method ? $client->request($method, $path) : $this->send($client, $method, $path, ['key' => 'canary', 'names' => ['en' => 'Canary'], 'email' => 'canary-new@example.org', 'reason' => 'x', 'lists' => [], 'name' => 'x', 'criteria' => []]);

        self::assertSame([403, self::FORBIDDEN], [$response->getStatusCode(), $response->getContent(false)]);
        self::assertSame([1, 0, 0, 'confirmed'], [(int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_subscriber'), (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_list'), (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_segment'), self::db()->fetchOne('SELECT status FROM newsletter_subscriber WHERE id = ?', [$person])]);
    }

    public function testListsAndSegmentsAreCheckedAndCountOnlyConfirmedPeople(): void
    {
        // Memberships: confirmed, pending, unsubscribed and blocked people are on the list; only the confirmed ones count as reachable.
        $this->seed();
        $people = ['ada@example.org' => self::subscriber('ada@example.org'), 'bob@example.org' => self::subscriber('bob@example.org', 'de'), 'cy@example.org' => self::subscriber('cy@example.org', 'en', 'pending'), 'di@example.org' => self::subscriber('di@example.org', 'en', 'unsubscribed')];
        self::db()->executeStatement("UPDATE newsletter_subscriber SET status = 'blocked' WHERE email = 'di@example.org'");
        $admin = $this->signedIn(Profile::Admin);
        $news = $this->send($admin, 'POST', '/api/admin/newsletter/lists', ['key' => 'news', 'names' => ['en' => 'News', 'de' => 'Neuigkeiten'], 'public' => true]);
        self::assertSame(201, $news->getStatusCode());
        $newsId = $news->toArray()['id'];
        $private = $this->send($admin, 'POST', '/api/admin/newsletter/lists', ['key' => 'vip', 'names' => ['en' => 'VIP'], 'public' => false])->toArray()['id'];

        foreach ([['key' => 'News', 'names' => ['en' => 'x']], ['key' => 'bad key', 'names' => ['en' => 'x']], ['key' => 'ok', 'names' => []], ['key' => 'ok', 'names' => ['xx' => 'x']], ['key' => 'ok', 'names' => ['en' => "a\nb"]]] as $body) {
            self::assertSame(422, $this->send($admin, 'POST', '/api/admin/newsletter/lists', $body)->getStatusCode(), json_encode($body, \JSON_THROW_ON_ERROR));
        }
        self::assertSame(409, $this->send($admin, 'POST', '/api/admin/newsletter/lists', ['key' => 'news', 'names' => ['en' => 'Again']])->getStatusCode(), 'A key is unique.');

        foreach ($people as $id) {
            self::assertSame(200, $this->send($admin, 'PUT', '/api/admin/newsletter/subscribers/' . $id . '/lists', ['lists' => [$newsId]])->getStatusCode());
        }
        self::assertSame(422, $this->send($admin, 'PUT', '/api/admin/newsletter/subscribers/' . $people['ada@example.org'] . '/lists', ['lists' => [self::ID]])->getStatusCode(), 'An unknown list is refused.');
        $overview = $admin->request('GET', '/api/admin/newsletter/lists')->toArray();
        self::assertSame([['news', 4, 2], ['vip', 0, 0]], array_map(static fn (array $list): array => [$list['key'], $list['members'], $list['confirmed']], $overview['lists']));

        // A segment holds only the five criteria; a behavioural one cannot be saved, and the count is the confirmed people only.
        foreach ([['opened' => 'yes'], ['list' => self::ID], ['locale' => 'xx'], ['from' => '2026-02-30'], ['from' => '2026-05-01', 'to' => '2026-04-01'], ['source' => 'Form']] as $criteria) {
            self::assertSame(422, $this->send($admin, 'POST', '/api/admin/newsletter/segments', ['name' => 'Bad', 'criteria' => $criteria])->getStatusCode(), json_encode($criteria, \JSON_THROW_ON_ERROR));
        }
        $segment = $this->send($admin, 'POST', '/api/admin/newsletter/segments', ['name' => 'German readers', 'criteria' => ['list' => $newsId, 'locale' => 'de']]);
        self::assertSame([201, 1], [$segment->getStatusCode(), $segment->toArray()['confirmed']]);
        $filtered = $admin->request('GET', '/api/admin/newsletter/subscribers?list=' . $newsId . '&status=confirmed')->toArray();
        self::assertEqualsCanonicalizing(['ada@example.org', 'bob@example.org'], array_column($filtered['items'], 'email'));

        // A list that an unfinished campaign targets cannot be deleted; otherwise the memberships go with it.
        self::assertSame(422, $this->send($admin, 'POST', '/api/admin/newsletter/campaigns', ['name' => 'To news', 'content' => ['en' => ['subject' => 'S', 'preheader' => '', 'body' => 'B']], 'target' => ['lists' => (object) [$newsId], 'segmentId' => '']])->getStatusCode());
        $campaign = $this->send($admin, 'POST', '/api/admin/newsletter/campaigns', ['name' => 'To news', 'content' => ['en' => ['subject' => 'S', 'preheader' => '', 'body' => 'B']], 'target' => ['lists' => [$newsId], 'segmentId' => '']])->toArray();
        self::assertSame([$newsId], $campaign['target']['lists']);
        self::assertSame(409, $this->send($admin, 'DELETE', '/api/admin/newsletter/lists/' . $newsId)->getStatusCode());
        self::assertSame(204, $this->send($admin, 'DELETE', '/api/admin/newsletter/lists/' . $private)->getStatusCode());
        self::assertSame(204, $this->send($admin, 'DELETE', '/api/admin/newsletter/lists/' . $private)->getStatusCode(), 'Idempotent.');
        self::assertSame(422, $this->send($admin, 'POST', '/api/admin/newsletter/campaigns', ['name' => 'Bad', 'content' => [], 'target' => ['lists' => [self::ID]]])->getStatusCode());
    }

    public function testSelectedNonAdjacentListsAndSegmentsUseTheSameAuthorizedRowGuards(): void
    {
        $this->seed();
        $admin = $this->signedIn(Profile::Admin);
        $reader = $this->signedIn(Profile::Editorial);

        foreach (['lists', 'segments'] as $kind) {
            $ids = [];

            foreach (['first', 'sentinel', 'third', 'conflict'] as $name) {
                $body = 'lists' === $kind ? ['key' => $name, 'names' => ['en' => $name]] : ['name' => $name, 'criteria' => []];
                $ids[] = $this->send($admin, 'POST', '/api/admin/newsletter/' . $kind, $body)->toArray()['id'];
            }
            $target = 'lists' === $kind ? ['lists' => [$ids[3]]] : ['segmentId' => $ids[3]];
            $campaign = $this->send($admin, 'POST', '/api/admin/newsletter/campaigns', ['name' => $kind, 'content' => [], 'target' => $target]);
            self::assertSame(201, $campaign->getStatusCode(), $campaign->getContent(false));

            foreach ([$ids[0], $ids[2]] as $id) {
                self::assertSame(403, $this->send($reader, 'DELETE', '/api/admin/newsletter/' . $kind . '/' . $id)->getStatusCode());
            }
            self::assertEqualsCanonicalizing($ids, array_column($admin->request('GET', '/api/admin/newsletter/lists')->toArray()[$kind], 'id'));

            foreach ([$ids[0], $ids[2]] as $id) {
                self::assertSame(204, $this->send($admin, 'DELETE', '/api/admin/newsletter/' . $kind . '/' . $id)->getStatusCode());
            }

            if ('lists' === $kind) {
                self::assertSame(409, $this->send($admin, 'DELETE', '/api/admin/newsletter/lists/' . $ids[3])->getStatusCode());
            }
            self::assertEqualsCanonicalizing([$ids[1], $ids[3]], array_column($admin->request('GET', '/api/admin/newsletter/lists')->toArray()[$kind], 'id'));
        }
    }

    public function testOverviewCountsMatchSubscriberFiltersIncludingDemoMembersInEveryLanguage(): void
    {
        $admin = $this->signedIn(Profile::Admin);
        $news = $this->send($admin, 'POST', '/api/admin/newsletter/lists', ['key' => 'news', 'names' => ['en' => 'News']])->toArray()['id'];
        $other = $this->send($admin, 'POST', '/api/admin/newsletter/lists', ['key' => 'other', 'names' => ['en' => 'Other']])->toArray()['id'];
        $demo = self::subscriber('demo@example.invalid', 'en');
        $german = self::subscriber('german@example.org', 'de');
        $french = self::subscriber('french@example.org', 'fr');
        $pending = self::subscriber('pending@example.org', 'de', 'pending');
        $unsubscribed = self::subscriber('unsubscribed@example.org', 'fr', 'unsubscribed');
        $blocked = self::subscriber('blocked@example.org', 'en');
        $erased = self::subscriber('erased@example.org', 'en');
        self::subscriber('outside@example.org', 'en');

        foreach ([$demo, $german, $french, $pending, $unsubscribed, $blocked, $erased] as $id) {
            self::assertSame(200, $this->send($admin, 'PUT', '/api/admin/newsletter/subscribers/' . $id . '/lists', ['lists' => [$news, $other]])->getStatusCode());
        }
        self::assertSame('blocked', $this->send($admin, 'POST', '/api/admin/newsletter/subscribers/' . $blocked . '/block', ['reason' => 'Requested'])->toArray()['subscriber']['status']);
        $now = self::getContainer()->get(Clock::class)->now();

        // Multiple consent records and memberships must not multiply a subscriber or hide a demo member.
        foreach ([ConsentRecord::SOURCE_DEMO, ConsentRecord::SOURCE_FORM, ConsentRecord::SOURCE_FORM] as $source) {
            self::getContainer()->get(ConsentRecords::class)->add(new ConsentRecord(Uuid::v7()->toRfc4122(), $demo, ConsentRecord::PURPOSE_NEWSLETTER, ConsentRecord::IMPORTED, 'v1', 'en', $source, $now));
        }

        foreach ([false, true] as $erase) {
            if ($erase) {
                self::assertSame(204, $this->send($admin, 'POST', '/api/admin/newsletter/subscribers/' . $erased . '/trash')->getStatusCode());
                self::assertSame(204, $this->send($admin, 'DELETE', '/api/admin/newsletter/subscribers/' . $erased)->getStatusCode());
            }
            $members = $admin->request('GET', '/api/admin/newsletter/subscribers?list=' . $news)->toArray();
            $confirmed = $admin->request('GET', '/api/admin/newsletter/subscribers?list=' . $news . '&status=confirmed')->toArray();
            self::assertSame([$erase ? 6 : 7, $erase ? 3 : 4], [$members['total'], $confirmed['total']]);
            self::assertEqualsCanonicalizing(['en', 'de', 'fr'], array_unique(array_column($confirmed['items'], 'locale')));
            $overview = $admin->request('GET', '/api/admin/newsletter/lists')->toArray();
            $row = array_column($overview['lists'], null, 'id')[$news];
            self::assertSame([$members['total'], $confirmed['total']], [$row['members'], $row['confirmed']]);
        }

        foreach ([
            ['list' => $news],
            ['list' => $news, 'locale' => 'en', 'source' => 'demo', 'from' => $now->format('Y-m-d'), 'to' => $now->format('Y-m-d')],
            ['list' => $news, 'locale' => 'de'],
            ['list' => $news, 'to' => $now->modify('-1 day')->format('Y-m-d')],
            ['list' => $news, 'from' => $now->modify('+1 day')->format('Y-m-d')],
        ] as $criteria) {
            $expected = $admin->request('GET', '/api/admin/newsletter/subscribers?' . http_build_query(['status' => 'confirmed'] + $criteria))->toArray()['total'];
            $segment = $this->send($admin, 'POST', '/api/admin/newsletter/segments', ['name' => 'Readers', 'criteria' => $criteria])->toArray();
            self::assertSame($expected, $segment['confirmed']);
            $updated = $this->send($admin, 'PUT', '/api/admin/newsletter/segments/' . $segment['id'], ['name' => 'Updated readers', 'criteria' => $criteria])->toArray();
            self::assertSame($expected, $updated['confirmed']);
            $segments = $admin->request('GET', '/api/admin/newsletter/lists')->toArray()['segments'];
            self::assertSame($expected, array_column($segments, 'confirmed', 'id')[$segment['id']]);
        }

        $audience = self::getContainer()->get(CampaignAudience::class);
        $target = new CampaignTarget([$news]);
        self::assertSame(['de' => 1, 'fr' => 1], $audience->perLocale($target), 'Campaigns still exclude demo and non-confirmed subscribers.');
        self::assertEqualsCanonicalizing([$german, $french], array_column($audience->after('', 100, $target), 'id'));
        self::assertFalse($audience->isConfirmed($demo), 'Demo protection remains active at dispatch.');
    }

    public function testImportKeepsItsOwnBodyErrors(): void
    {
        $this->seed();
        $admin = $this->signedIn(Profile::Admin);
        $path = '/api/admin/newsletter/imports';
        $broken = $admin->request('POST', $path, ['headers' => ['Origin' => self::ORIGIN, 'Content-Type' => 'application/json'], 'body' => '{']);
        self::assertSame(422, $broken->getStatusCode());
        self::assertSame('invalid_request', $broken->toArray(false)['code']);

        $large = $this->send($admin, 'POST', $path, ['csv' => str_repeat('x', ImportSubscribers::MAX_BYTES + 4096)]);
        self::assertSame(422, $large->getStatusCode());
        self::assertSame('validation', $large->toArray(false)['code']);
        self::assertSame([['field' => 'csv', 'code' => 'too_large']], $large->toArray(false)['violations']);
    }

    public function testMembershipsComeInWithTheImportAndLeaveWithTheExportAndTheErasure(): void
    {
        $this->seed();
        $admin = $this->signedIn(Profile::Admin);
        $news = $this->send($admin, 'POST', '/api/admin/newsletter/lists', ['key' => 'news', 'names' => ['en' => 'News']])->toArray()['id'];
        $this->send($admin, 'POST', '/api/admin/newsletter/lists', ['key' => 'vip', 'names' => ['en' => 'VIP']]);
        $report = $this->send($admin, 'POST', '/api/admin/newsletter/imports', ['csv' => "email,list\nada@example.org,news|vip\nbob@example.org,\ncy@example.org,gone\ndi@example.org,NEWS\n", 'mode' => 'pending'])->toArray();
        self::assertSame([3, ['unknown_list' => 1]], [$report['created'], $report['reasons']]);
        self::assertSame(3, (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_list_member'));
        $ada = (string) self::db()->fetchOne("SELECT id FROM newsletter_subscriber WHERE email = 'ada@example.org'");

        $csv = $admin->request('GET', '/api/admin/newsletter/export.csv?list=' . $news)->getContent();
        $lines = array_values(array_filter(explode("\r\n", $csv), static fn (string $line): bool => '' !== $line));
        $rows = array_map(static fn (string $line): array => str_getcsv($line, ',', '"', ''), $lines);
        $header = array_shift($rows);
        self::assertSame(['email', 'status', 'locale', 'created_at', 'confirmed_at', 'unsubscribed_at', 'consent_events', 'consent_source', 'consent_evidence', 'lists', 'name'], $header);
        self::assertCount(2, $rows);
        $exported = [];

        foreach ($rows as $row) {
            self::assertCount(\count($header), $row, 'Every CSV row aligns with the header.');
            self::assertIsString($row[0]);
            $exported[$row[0]] = array_combine($header, $row);
        }
        self::assertSame('news|vip', $exported['ada@example.org']['lists']);
        self::assertSame('news', $exported['di@example.org']['lists']);
        self::assertSame(['', ''], array_column($exported, 'name'), 'Imported subscribers without names keep empty name cells.');
        self::assertSame(['news', 'vip'], array_column($admin->request('GET', '/api/admin/newsletter/subscribers/' . $ada)->toArray()['lists'], 'key'));
        self::assertSame([['import', 'list_joined', 'list:news'], ['import', 'list_joined', 'list:vip']], self::db()->fetchAllNumeric("SELECT source, event, evidence FROM newsletter_consent WHERE subscriber_id = ? AND event IN ('list_joined', 'list_left') ORDER BY evidence", [$ada]), 'The import records every membership in the consent timeline.');

        self::assertSame(204, $this->send($admin, 'POST', '/api/admin/newsletter/subscribers/' . $ada . '/trash')->getStatusCode());
        $this->send($admin, 'DELETE', '/api/admin/newsletter/subscribers/' . $ada);
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_list_member'), 'The erasure takes the memberships of the person.');
    }

    public function testAPersonAddedByHandStartsPendingAndABlockIsKeptWithItsReason(): void
    {
        $this->seed();
        $admin = $this->signedIn(Profile::Admin);
        $added = $this->send($admin, 'POST', '/api/admin/newsletter/subscribers', ['email' => 'New.Person@Example.org', 'locale' => 'de']);
        self::assertSame([201, 'pending', true], [$added->getStatusCode(), $added->toArray()['status'], $added->toArray()['mailed']]);
        $id = $added->toArray()['id'];
        self::assertSame(['new.person@example.org', 'de', 'pending'], self::db()->fetchNumeric('SELECT email, locale, status FROM newsletter_subscriber WHERE id = ?', [$id]));
        self::assertSame(1, (int) self::db()->fetchOne("SELECT COUNT(*) FROM mail_intent WHERE occasion = 'newsletter_confirm' AND address = 'new.person@example.org'"), 'The double opt-in mail is queued.');
        self::assertSame(['requested'], self::db()->fetchFirstColumn('SELECT event FROM newsletter_consent WHERE subscriber_id = ?', [$id]));

        foreach ([['email' => 'not-an-address'], ['email' => 'x@example.org', 'locale' => 'xx'], ['email' => 'x@example.org', 'lists' => [self::ID]], ['email' => 'x@example.org', 'extra' => 1]] as $body) {
            self::assertContains($this->send($admin, 'POST', '/api/admin/newsletter/subscribers', $body)->getStatusCode(), [400, 422], json_encode($body, \JSON_THROW_ON_ERROR));
        }
        $again = $this->send($admin, 'POST', '/api/admin/newsletter/subscribers', ['email' => 'new.person@example.org']);
        self::assertSame([409, 'known'], [$again->getStatusCode(), $again->toArray(false)['violations'][0]['code']]);

        self::assertSame(422, $this->send($admin, 'POST', '/api/admin/newsletter/subscribers/' . $id . '/block', ['reason' => ''])->getStatusCode());
        self::assertSame('blocked', $this->send($admin, 'POST', '/api/admin/newsletter/subscribers/' . $id . '/block', ['reason' => 'Asked by phone'])->toArray()['subscriber']['status']);
        $this->send($admin, 'POST', '/api/admin/newsletter/subscribers/' . $id . '/block', ['reason' => 'Asked by phone']);
        self::assertSame(['requested', 'blocked'], self::db()->fetchFirstColumn('SELECT event FROM newsletter_consent WHERE subscriber_id = ? ORDER BY occurred_at, id', [$id]), 'Idempotent: one block record.');
        self::assertSame(404, $this->send($admin, 'POST', '/api/admin/newsletter/subscribers/' . self::ID . '/block', ['reason' => 'x'])->getStatusCode());
    }

    public function testThePreferenceCentreChangesListsAndLanguageThroughItsOwnToken(): void
    {
        $this->seed();
        $admin = $this->signedIn(Profile::Admin);
        $news = $this->send($admin, 'POST', '/api/admin/newsletter/lists', ['key' => 'news', 'names' => ['en' => 'News'], 'public' => true])->toArray()['id'];
        $tips = $this->send($admin, 'POST', '/api/admin/newsletter/lists', ['key' => 'tips', 'names' => ['en' => 'Tips'], 'public' => true])->toArray()['id'];
        $vip = $this->send($admin, 'POST', '/api/admin/newsletter/lists', ['key' => 'vip', 'names' => ['en' => 'VIP'], 'public' => false])->toArray()['id'];
        $ada = self::subscriber('ada@example.org');
        $this->send($admin, 'PUT', '/api/admin/newsletter/subscribers/' . $ada . '/lists', ['lists' => [$news, $vip]]);
        self::assertSame([['admin', 'list_joined', 'list:news'], ['admin', 'list_joined', 'list:vip']], $this->listEvents($ada), 'The operator joins are recorded.');
        $tokens = self::getContainer()->get(NewsletterTokens::class);
        $token = $tokens->preferencesToken($ada);
        $public = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);

        $other = self::subscriber('unrelated@example.org');
        self::db()->executeStatement('UPDATE newsletter_subscriber SET name = ? WHERE id = ?', ['Unrelated Canary', $other]);
        $unrelated = self::db()->fetchAssociative('SELECT * FROM newsletter_subscriber WHERE id = ?', [$other]);
        $consents = self::db()->fetchAllAssociative('SELECT * FROM newsletter_consent ORDER BY id');
        $patch = ['token' => $token, 'locale' => 'en', 'lists' => [$news, $vip]];

        // Name-only changes must persist, with no consent version changes. Old clients omit it and preserve it.
        foreach ([['name' => '  Zoë 李  '], [], ['name' => null], ['name' => 'Ada'], ['name' => ''], ['name' => 'Ada'], ['name' => '   '], ['name' => 'Ada']] as $change) {
            $response = $this->send($public, 'POST', '/api/newsletter/preferences', $patch + $change);
            self::assertSame(204, $response->getStatusCode());
            self::assertStringContainsString('no-store', $response->getHeaders(false)['cache-control'][0]);
            $expected = array_key_exists('name', $change) ? (null === $change['name'] || '' === trim($change['name']) ? null : trim($change['name'])) : 'Zoë 李';
            self::assertSame($expected, self::db()->fetchOne('SELECT name FROM newsletter_subscriber WHERE id = ?', [$ada]));
            self::assertSame($expected, $this->send($public, 'POST', '/api/newsletter/preferences/read', ['token' => $token])->toArray()['name']);
        }
        self::assertSame($consents, self::db()->fetchAllAssociative('SELECT * FROM newsletter_consent ORDER BY id'));
        self::assertSame($unrelated, self::db()->fetchAssociative('SELECT * FROM newsletter_subscriber WHERE id = ?', [$other]));

        $shown = $this->send($public, 'POST', '/api/newsletter/preferences/read', ['token' => $token]);
        $view = $shown->toArray();
        self::assertSame(['a***@example.org', 'en', 'Ada'], [$view['address'], $view['locale'], $view['name']]);
        self::assertStringNotContainsString('Unrelated Canary', $shown->getContent());
        self::assertSame([['news', true], ['tips', false], ['vip', true]], array_map(static fn (array $list): array => [$list['key'], $list['subscribed']], $view['lists']));
        self::assertSame($tokens->unsubscribeToken($ada), $view['unsubscribeToken'], 'The page links the one-click unsubscribe of the person.');
        self::assertStringNotContainsString('ada@example.org', $shown->getContent());
        self::assertStringContainsString('no-store', $shown->getHeaders(false)['cache-control'][0]);

        // Leaves news, joins tips, tries to join nothing private it is not on, switches to German; a private list it is on can be left.
        self::assertSame(204, $this->send($public, 'POST', '/api/newsletter/preferences', ['token' => $token, 'locale' => 'de', 'lists' => [$tips]])->getStatusCode());
        self::assertSame(['de', [$tips]], [self::db()->fetchOne('SELECT locale FROM newsletter_subscriber WHERE id = ?', [$ada]), self::db()->fetchFirstColumn('SELECT list_id FROM newsletter_list_member WHERE subscriber_id = ?', [$ada])]);
        self::assertSame([['admin', 'list_joined', 'list:news'], ['admin', 'list_joined', 'list:vip'], ['form', 'list_joined', 'list:tips'], ['form', 'list_left', 'list:news'], ['form', 'list_left', 'list:vip']], $this->listEvents($ada), 'Joining and leaving in the preference centre is recorded too.');
        $bob = self::subscriber('bob@example.org');
        self::assertSame(204, $this->send($public, 'POST', '/api/newsletter/preferences', ['token' => $tokens->preferencesToken($bob), 'locale' => 'en', 'lists' => [$vip, $news]])->getStatusCode());
        self::assertSame([$news], self::db()->fetchFirstColumn('SELECT list_id FROM newsletter_list_member WHERE subscriber_id = ?', [$bob]), 'A private list cannot be joined from the centre.');

        // Another kind of token, a forged one and an unknown one open nothing and change nothing; the update answers alike.
        foreach ([$tokens->unsubscribeToken($ada), substr($token, 0, -1) . (str_ends_with($token, '0') ? '1' : '0'), 'nonsense'] as $bad) {
            $refused = $this->send($public, 'POST', '/api/newsletter/preferences/read', ['token' => $bad]);
            self::assertSame(404, $refused->getStatusCode());
            self::assertStringContainsString('no-store', $refused->getHeaders(false)['cache-control'][0]);
            self::assertSame(204, $this->send($public, 'POST', '/api/newsletter/preferences', ['token' => $bad, 'locale' => 'fr', 'lists' => [], 'name' => 'Forbidden Change'])->getStatusCode());
        }
        self::assertSame(['de', 'Ada'], self::db()->fetchNumeric('SELECT locale, name FROM newsletter_subscriber WHERE id = ?', [$ada]));
        self::assertSame(422, $this->send($public, 'POST', '/api/newsletter/preferences', ['token' => $token, 'locale' => 'xx', 'lists' => []])->getStatusCode());

        foreach (['pending', 'unsubscribed', 'blocked'] as $status) {
            self::db()->executeStatement('UPDATE newsletter_subscriber SET status = ? WHERE id = ?', [$status, $ada]);
            self::assertSame(204, $this->send($public, 'POST', '/api/newsletter/preferences', ['token' => $token, 'locale' => 'de', 'lists' => [$tips], 'name' => 'Change for ' . $status])->getStatusCode());
            self::assertSame(['Change for pending', $status], self::db()->fetchNumeric('SELECT name, status FROM newsletter_subscriber WHERE id = ?', [$ada]));
        }
    }

    /** @return iterable<string, array{mixed}> */
    public static function invalidPreferenceNames(): iterable
    {
        foreach ([str_repeat('界', 121), "Ada\r", "Ada\n", "Ada\0", 42, false, [], ['value' => 'Ada']] as $index => $name) {
            yield 'invalid name ' . $index => [$name];
        }
    }

    #[DataProvider('invalidPreferenceNames')]
    public function testPreferenceNameViolationsAreFixedAndChangeNothing(mixed $name): void
    {
        $public = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $this->seed();
        $id = self::subscriber('ada@example.org');
        self::db()->executeStatement('UPDATE newsletter_subscriber SET name = ? WHERE id = ?', ['Stored Canary', $id]);
        $before = self::db()->fetchAllAssociative('SELECT * FROM newsletter_subscriber ORDER BY id');
        $response = $this->send($public, 'POST', '/api/newsletter/preferences', ['token' => self::getContainer()->get(NewsletterTokens::class)->preferencesToken($id), 'locale' => 'de', 'lists' => [], 'name' => $name]);
        self::assertSame(422, $response->getStatusCode());
        self::assertSame([
            'type'       => 'about:blank', 'title' => 'Unprocessable Content', 'status' => 422,
            'detail'     => 'The request could not be processed.', 'code' => 'validation',
            'violations' => [['field' => 'name', 'code' => 'invalid']],
        ], $response->toArray(false), 'No input or stored value is echoed.');
        self::assertStringContainsString('no-store', $response->getHeaders(false)['cache-control'][0]);
        self::assertSame($before, self::db()->fetchAllAssociative('SELECT * FROM newsletter_subscriber ORDER BY id'));
    }

    /** #1332: a preference link runs out; the page then reads 410, the update changes nothing, and a fresh mail brings a working link. */
    public function testAPreferenceLinkExpiresAndAFreshOneWorks(): void
    {
        $public = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $this->seed();
        $ada = self::subscriber('ada@example.org');
        self::db()->executeStatement('UPDATE newsletter_subscriber SET name = ? WHERE id = ?', ['Expired Canary', $ada]);
        $secret = (string) self::getContainer()->getParameter('kernel.secret');
        $mailedAt = static fn (string $ago): NewsletterTokens => new NewsletterTokens($secret, 'http://localhost', new MutableClock(self::getContainer()->get(Clock::class)->now()->modify($ago)->format('Y-m-d H:i:s')), 90);

        self::assertSame(200, $this->send($public, 'POST', '/api/newsletter/preferences/read', ['token' => $mailedAt('-89 days')->preferencesToken($ada)])->getStatusCode(), 'Still valid inside the 90 days.');
        $old = $mailedAt('-91 days')->preferencesToken($ada);
        $gone = $this->send($public, 'POST', '/api/newsletter/preferences/read', ['token' => $old]);
        self::assertSame([410, 'link_expired'], [$gone->getStatusCode(), $gone->toArray(false)['code'] ?? null]);
        self::assertStringNotContainsString('ada@example.org', $gone->getContent(false));
        self::assertStringNotContainsString('Expired Canary', $gone->getContent(false));
        self::assertStringContainsString('no-store', $gone->getHeaders(false)['cache-control'][0]);
        self::assertSame(204, $this->send($public, 'POST', '/api/newsletter/preferences', ['token' => $old, 'locale' => 'de', 'lists' => [], 'name' => null])->getStatusCode());
        self::assertSame(['en', 'Expired Canary'], self::db()->fetchNumeric('SELECT locale, name FROM newsletter_subscriber WHERE id = ?', [$ada]), 'An expired link changes nothing.');
        self::assertSame(200, $this->send($public, 'POST', '/api/newsletter/preferences/read', ['token' => self::getContainer()->get(NewsletterTokens::class)->preferencesToken($ada)])->getStatusCode(), 'A newer mail carries a working link.');
        self::assertStringEndsWith('/de/newsletter/preferences/test', $mailedAt('now')->testPreferencesUrl('de'), 'The test-mail link carries the language prefix of the page.');
    }

    /** #1495: working contact mail alone does not offer a newsletter; a public list does. */
    public function testReadySendingWithoutAPublicListOffersNoNewsletter(): void
    {
        $this->seed();
        $admin = $this->signedIn(Profile::Admin);
        $client = $this->signupClient(offered: false);
        $now = new \DateTimeImmutable();
        $config = ['host' => 'smtp.example.test', 'port' => 587, 'encryption' => 'starttls', 'username' => '', 'password' => null];
        $accounts = self::getContainer()->get(MailAccounts::class);
        $accounts->save(MailAccount::create('Test', 'Test', $config, $config, $now, 'test'));
        $account = $accounts->current() ?? throw new \LogicException('Seeded account missing.');
        $account->markSmtpVerified($account->smtpFingerprint());
        $accounts->save($account);
        $this->send($admin, 'POST', '/api/admin/newsletter/lists', ['key' => 'vip', 'names' => ['en' => 'VIP'], 'public' => false]);
        self::assertSame($this->moduleOffLists($client), $this->unavailableLists($client), 'SMTP is ready but no list is public.');
        self::assertFalse(self::getContainer()->get(NewsletterAvailability::class)->canSend(), 'The privacy paragraph follows the same rule.');

        $this->send($admin, 'POST', '/api/admin/newsletter/lists', ['key' => 'news', 'names' => ['en' => 'News'], 'public' => true]);
        self::assertTrue($this->offeredLists($client)['available']);
        self::assertTrue(self::getContainer()->get(NewsletterAvailability::class)->canSend());
    }

    public function testTheSignUpFormOffersPublicListsOnlyAndTheTicksJoinThemAfterwards(): void
    {
        $this->seed();
        $admin = $this->signedIn(Profile::Admin);
        $news = $this->send($admin, 'POST', '/api/admin/newsletter/lists', ['key' => 'news', 'names' => ['en' => 'News'], 'public' => true])->toArray()['id'];
        $vip = $this->send($admin, 'POST', '/api/admin/newsletter/lists', ['key' => 'vip', 'names' => ['en' => 'VIP'], 'public' => false])->toArray()['id'];
        $client = $this->signupClient(offered: false);
        self::assertSame($this->moduleOffLists($client), $this->unavailableLists($client), 'No account hides the lists.');
        $now = new \DateTimeImmutable();
        $config = ['host' => 'smtp.example.test', 'port' => 587, 'encryption' => 'starttls', 'username' => '', 'password' => null];
        $account = MailAccount::create('Test', 'Test', $config, $config, $now, 'test');
        $accounts = self::getContainer()->get(MailAccounts::class);
        $accounts->save($account);
        self::assertSame($this->moduleOffLists($client), $this->unavailableLists($client), 'Unverified SMTP hides the lists.');
        $account = $accounts->current() ?? throw new \LogicException('Seeded account missing.');
        $account->markSmtpVerified($account->smtpFingerprint());
        $accounts->save($account);
        self::assertTrue($this->offeredLists($client)['available']);
        $account = $accounts->current() ?? throw new \LogicException('Seeded account missing.');
        $account->updatePolicy($account->version(), 'allowed', 'none', '', true, [], $now, 'test');
        $accounts->save($account);
        self::assertSame($this->moduleOffLists($client), $this->unavailableLists($client), 'A pause hides the lists.');
        $account = $accounts->current() ?? throw new \LogicException('Seeded account missing.');
        $account->updatePolicy($account->version(), 'allowed', 'none', '', false, [], $now, 'test');
        $accounts->save($account);
        $holds = self::getContainer()->get(BulkMailHolds::class);
        $holds->hold($now);
        self::assertSame($this->moduleOffLists($client), $this->unavailableLists($client), 'The safety hold hides the lists.');
        $holds->resume($now);
        $offered = $this->offeredLists($client)['lists'];
        self::assertSame([['news']], [array_column($offered, 'key')]);

        self::assertSame(202, $this->signup($client, $this->signupPayload('ada@example.org', ['lists' => [$news, $vip, 'junk']]))->getStatusCode());
        self::assertSame([$news], self::db()->fetchFirstColumn('SELECT m.list_id FROM newsletter_list_member m JOIN newsletter_subscriber s ON s.id = m.subscriber_id WHERE s.email = ?', ['ada@example.org']), 'Only the public list is joined.');
        self::assertSame(['pending'], self::db()->fetchFirstColumn("SELECT status FROM newsletter_subscriber WHERE email = 'ada@example.org'"));
        self::assertSame(422, $this->signup($client, $this->signupPayload('bob@example.org', ['lists' => 'news']), '198.51.100.11')->getStatusCode());

        // Double opt-in: the ticks are only a request until the link is used; the consent record of the list is written with the confirmation.
        $ada = (string) self::db()->fetchOne("SELECT id FROM newsletter_subscriber WHERE email = 'ada@example.org'");
        self::assertSame([], $this->listEvents($ada), 'Before the confirmation no list consent exists.');
        $client->request('POST', '/api/newsletter/confirm', ['headers' => ['Content-Type' => 'application/json'], 'json' => ['token' => $this->confirmationToken('ada@example.org')]]);
        self::assertSame([['form', 'list_joined', 'list:news']], $this->listEvents($ada), 'The confirmation records the ticked public list.');
    }

    /** A person who left a list and ticks it again at a new sign-up gets a new `list_joined` record when the link is used; a list still joined gets none. */
    public function testATickAfterLeavingIsRecordedAgainAtTheConfirmation(): void
    {
        $this->seed();
        $admin = $this->signedIn(Profile::Admin);
        $news = $this->send($admin, 'POST', '/api/admin/newsletter/lists', ['key' => 'news', 'names' => ['en' => 'News'], 'public' => true])->toArray()['id'];
        $tips = $this->send($admin, 'POST', '/api/admin/newsletter/lists', ['key' => 'tips', 'names' => ['en' => 'Tips'], 'public' => true])->toArray()['id'];
        $ada = self::subscriber('ada@example.org');
        $this->send($admin, 'PUT', '/api/admin/newsletter/subscribers/' . $ada . '/lists', ['lists' => [$news, $tips]]);
        $this->send($admin, 'PUT', '/api/admin/newsletter/subscribers/' . $ada . '/lists', ['lists' => [$tips]]);
        $c = self::getContainer();
        $c->get(NewsletterLists::class)->replace($ada, [$news, $tips], new \DateTimeImmutable());
        $subscriber = $c->get(Subscribers::class)->byId($ada) ?? throw new \LogicException('Seeded.');
        $c->get(ListConsent::class)->confirmed($subscriber, ConsentRecord::SOURCE_FORM, new \DateTimeImmutable());

        self::assertSame([['admin', 'list_joined', 'list:news'], ['admin', 'list_joined', 'list:tips'], ['admin', 'list_left', 'list:news'], ['form', 'list_joined', 'list:news']], $this->listEvents($ada));
    }

    /** @return list<array{string, string, string}> source, event and list of the list events of a subscriber */
    private function listEvents(string $id): array
    {
        /** @var list<array{string, string, string}> $rows */
        $rows = self::db()->fetchAllNumeric("SELECT source, event, evidence FROM newsletter_consent WHERE subscriber_id = ? AND event IN ('list_joined', 'list_left') ORDER BY source, event, evidence", [$id]);

        return $rows;
    }

    /**
     * Each HTTP request reads the current sending gate.
     *
     * @phpstan-impure
     *
     * @return array<string, mixed>
     */
    private function offeredLists(Client $client): array
    {
        return $client->request('GET', '/api/newsletter/lists')->toArray();
    }

    /** @return array{int, string} */
    private function unavailableLists(Client $client): array
    {
        $response = $client->request('GET', '/api/newsletter/lists');
        self::assertSame(404, $response->getStatusCode());

        return [$response->getStatusCode(), $response->getContent(false)];
    }

    /** @return array{int, string} */
    private function moduleOffLists(Client $client): array
    {
        $states = self::getContainer()->get(ModuleStates::class);
        $states->save('newsletter', false);
        $response = $this->unavailableLists($client);
        $states->save('newsletter', true);

        return $response;
    }

    private function seed(): void
    {
        self::getContainer()->get(SettingsSeeder::class)->seed();
    }

    private function signedIn(Profile $profile): Client
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $this->seed();
        self::signInAs($client, self::staff('staff-' . $profile->name . '@example.org', profiles: [$profile]));

        return $client;
    }

    /** @param array<string, mixed> $body */
    private function send(Client $client, string $method, string $path, array $body = []): ResponseInterface
    {
        return $client->request($method, $path, ['headers' => ['Origin' => self::ORIGIN, 'Content-Type' => 'application/json'], 'body' => [] === $body ? '{}' : json_encode($body, \JSON_THROW_ON_ERROR)]);
    }
}
