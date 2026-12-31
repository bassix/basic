<?php

declare(strict_types=1);

namespace App\Tests\Functional\Newsletter;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Identity\Domain\Profile;
use App\Core\Newsletter\Application\NewsletterErasureLedger;
use App\Core\Newsletter\Application\NewsletterTokens;
use App\Core\Newsletter\Domain\Subscriber;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\StaffAccounts;
use Doctrine\ORM\EntityManagerInterface;
use Monolog\Handler\TestHandler;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Contracts\HttpClient\ResponseInterface;

/**
 * Subscriber management (R-30-20 to R-30-26, AK-30-09 to AK-30-11): who may reach it, the import with its report, the
 * export with neutralised cells and the access export and erasure of one person.
 */
#[Group('critical')]
final class NewsletterAdminTest extends ApiTestCase
{
    use StaffAccounts;

    private const string ORIGIN = 'http://localhost';

    private const string FORBIDDEN = '{"type":"about:blank","title":"Forbidden","status":403,"detail":"Access to this resource is not allowed."}';

    private const string ID = '018f0000-0000-7000-8000-000000000000';

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    /** @return iterable<string, array{Profile, string, string}> */
    public static function foreignProfiles(): iterable
    {
        foreach ([Profile::Editorial, Profile::Contact] as $profile) {
            foreach ([
                ['GET', '/api/admin/newsletter/signup-protection'], ['GET', '/api/admin/newsletter/subscribers'], ['GET', '/api/admin/newsletter/subscribers?status=confirmed'], ['GET', '/api/admin/newsletter/subscribers?limit=5&page=2'], ['GET', '/api/admin/newsletter/subscribers/' . self::ID],
                ['GET', '/api/admin/newsletter/subscribers/' . self::ID . '/export'], ['DELETE', '/api/admin/newsletter/subscribers/' . self::ID],
                ['PUT', '/api/admin/newsletter/subscribers/' . self::ID . '/lists'], ['POST', '/api/admin/newsletter/subscribers/' . self::ID . '/block'],
                ['GET', '/api/admin/newsletter/export.csv'], ['POST', '/api/admin/newsletter/imports'],
            ] as [$method, $path]) {
                yield $profile->name . ' ' . $method . ' ' . $path => [$profile, $method, $path];
            }
        }
    }

    #[DataProvider('foreignProfiles')]
    public function testEditorialStaffAndContactServiceGetA403WithoutData(Profile $profile, string $method, string $path): void
    {
        $id = $this->seedPerson('canary-subscriber@example.org', name: 'Private Canary 1705');
        $client = $this->signedIn($profile);
        $path = str_replace(self::ID, $id, $path);
        $response = 'GET' === $method ? $client->request($method, $path) : $this->send($client, $method, $path, ['csv' => "email\ncanary-import@example.org\n", 'mode' => 'pending']);

        self::assertSame([403, self::FORBIDDEN], [$response->getStatusCode(), $response->getContent(false)]);
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_subscriber'), 'Nothing was imported or erased.');
    }

    public function testTheListFiltersAndTheDetailShowsTheConsentTimeline(): void
    {
        $ada = $this->seedPerson('ada@example.org', name: 'Ada Example');
        $this->seedPerson('bob@example.org', 'de');
        self::db()->executeStatement("UPDATE newsletter_subscriber SET status = 'confirmed' WHERE id = ?", [$ada]);
        $admin = $this->signedIn(Profile::Admin);

        $all = $admin->request('GET', '/api/admin/newsletter/subscribers')->toArray();
        self::assertSame([2, ['pending' => 1, 'confirmed' => 1, 'unsubscribed' => 0, 'bounced' => 0, 'blocked' => 0, 'trash' => 0]], [$all['total'], $all['counts']]);
        $filtered = $admin->request('GET', '/api/admin/newsletter/subscribers?status=confirmed&search=bob')->toArray();
        self::assertSame([0, 1, 0], [$filtered['total'], $filtered['counts']['pending'], $filtered['counts']['confirmed']], 'The numbers follow every filter but the status.');
        self::assertSame($all['counts'], $filtered['totals'], 'The key figures hold all subscribers.');
        $names = array_column($all['items'], 'name', 'email');
        ksort($names);
        self::assertSame(['ada@example.org' => 'Ada Example', 'bob@example.org' => null], $names);
        self::assertSame(['bob@example.org'], array_column($admin->request('GET', '/api/admin/newsletter/subscribers?locale=de')->toArray()['items'], 'email'));
        self::assertSame(['ada@example.org'], array_column($admin->request('GET', '/api/admin/newsletter/subscribers?status=confirmed&search=ADA')->toArray()['items'], 'email'));
        self::assertSame([], $admin->request('GET', '/api/admin/newsletter/subscribers?search=%25')->toArray()['items'], 'A LIKE wildcard in the search is text.');
        self::assertSame(422, $admin->request('GET', '/api/admin/newsletter/subscribers?status=gone')->getStatusCode());
        self::assertSame(422, $admin->request('GET', '/api/admin/newsletter/subscribers?page=1x')->getStatusCode());

        $detail = $admin->request('GET', '/api/admin/newsletter/subscribers/' . $ada)->toArray();
        self::assertSame(['requested'], array_column($detail['consents'], 'event'));
        self::assertSame('Ada Example', $detail['subscriber']['name']);
        self::assertSame(404, $admin->request('GET', '/api/admin/newsletter/subscribers/' . self::ID)->getStatusCode());
    }

    public function testDisplayLimitsDoNotChangeCountsFiltersOrCsvSelection(): void
    {
        $admin = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::assertSame(401, $admin->request('GET', '/api/admin/newsletter/subscribers?limit=5&page=2')->getStatusCode());
        self::signInAs($admin, self::staff('page-admin@example.org'));

        for ($i = 0; $i < 101; ++$i) {
            $this->seedPerson('page-' . $i . '@example.org');
        }
        $base = '/api/admin/newsletter/subscribers';
        $default = $admin->request('GET', $base)->toArray();
        self::assertCount(25, $default['items']);
        self::assertSame([101, 1, 5, 101], [$default['total'], $default['page'], $default['pages'], $default['counts']['pending']]);
        $first = $admin->request('GET', $base . '?limit=5')->toArray();
        $second = $admin->request('GET', $base . '?limit=5&page=2')->toArray();
        self::assertSame([5, 5, 101, 2, 21], [\count($first['items']), \count($second['items']), $second['total'], $second['page'], $second['pages']]);
        self::assertSame(array_column(array_slice($default['items'], 5, 5), 'id'), array_column($second['items'], 'id'));
        self::assertSame($default['counts'], $second['counts']);

        foreach ([100, 101] as $limit) {
            $capped = $admin->request('GET', $base . '?limit=' . $limit)->toArray();
            self::assertSame([100, 2], [\count($capped['items']), $capped['pages']]);
        }
        $minimum = $admin->request('GET', $base . '?limit=0')->toArray();
        self::assertSame([1, 101], [\count($minimum['items']), $minimum['pages']]);
        $empty = $admin->request('GET', $base . '?limit=5&locale=de')->toArray();
        self::assertSame([[], 0, 1], [$empty['items'], $empty['total'], $empty['pages']]);
        $csv = $admin->request('GET', '/api/admin/newsletter/export.csv?status=pending&page=2&limit=5');
        self::assertCount(102, explode("\r\n", rtrim($csv->getContent(), "\r\n")), 'CSV selection covers every matching subscriber.');

        foreach (['bad', '-1', '1.5', 'NaN', '5&limit[]=5'] as $limit) {
            self::assertSame(422, $admin->request('GET', $base . '?limit=' . $limit)->getStatusCode());
        }
        self::assertSame([101, 101, 0], [(int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_subscriber'), (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_consent'), (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent')]);
    }

    public function testAuthorizedLookupAccessExportAndErasureWorkWhileNewsletterIsOff(): void
    {
        $id = $this->seedPerson('erase-off@example.org');
        $admin = $this->signedIn(Profile::Admin);
        self::getContainer()->get(\App\Core\Shared\Application\ModuleStates::class)->save('newsletter', false);

        $found = $admin->request('GET', '/api/admin/newsletter/subscribers?search=erase-off%40example.org&limit=5')->toArray();
        self::assertSame([$id], array_column($found['items'], 'id'));
        $path = '/api/admin/newsletter/subscribers/' . $found['items'][0]['id'];
        self::assertSame('erase-off@example.org', $admin->request('GET', $path)->toArray()['subscriber']['email']);
        $export = $admin->request('GET', $path . '/export');
        self::assertSame('erase-off@example.org', $export->toArray()['subscriber']['email']);
        self::assertStringContainsString('no-store', $export->getHeaders(false)['cache-control'][0]);

        foreach (['/api/admin/newsletter/export.csv', '/api/admin/newsletter/lists', '/api/admin/newsletter/campaigns'] as $disabled) {
            self::assertSame(404, $admin->request('GET', $disabled)->getStatusCode());
        }
        self::assertSame(404, $this->send($admin, 'POST', '/api/admin/newsletter/imports')->getStatusCode());
        self::assertSame(404, $this->send($admin, 'POST', '/api/admin/newsletter/subscribers')->getStatusCode());
        self::assertSame(404, $this->send($admin, 'POST', $path . '/block')->getStatusCode());
        self::assertSame(404, $this->send($admin, 'DELETE', $path . '/lists')->getStatusCode());
        self::signInAs($admin, self::staff('editor-off@example.org', profiles: [Profile::Editorial]));

        foreach (['/api/admin/newsletter/subscribers?search=erase-off', $path, $path . '/export'] as $protected) {
            $denied = $admin->request('GET', $protected);
            self::assertSame([403, self::FORBIDDEN], [$denied->getStatusCode(), $denied->getContent(false)]);
        }

        self::assertSame(403, $this->send($admin, 'DELETE', $path)->getStatusCode());
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_subscriber'));
        self::signInAs($admin, self::staff('admin-off@example.org'));
        self::assertSame(204, $this->send($admin, 'POST', $path . '/trash')->getStatusCode());
        self::assertSame(204, $this->send($admin, 'DELETE', $path)->getStatusCode());
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_subscriber'));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_consent'));
        self::assertSame([self::getContainer()->get(NewsletterTokens::class)->addressHash('erase-off@example.org')], self::db()->fetchFirstColumn('SELECT address_hash FROM newsletter_erasure'));
    }

    public function testTheImportCreatesPendingSubscribersAndReportsEverySkippedRow(): void
    {
        $this->seedPerson('known@example.org');
        $admin = $this->signedIn(Profile::Admin);
        $lines = ['email,locale,source,evidence'];

        for ($i = 1; $i <= 990; ++$i) {
            $lines[] = "person{$i}@example.org," . (0 === $i % 2 ? 'de' : 'en') . ',fair,';
        }
        // The extra rows: a duplicate (other case), role addresses, a formula cell, a known address, an invalid one and a CRLF-split quoted cell.
        $lines[] = 'PERSON1@example.org,en,fair,';
        $lines[] = 'info@example.org,en,,';
        $lines[] = 'NoReply@example.org,,,';
        $lines[] = '=cmd|\' /C calc\'!A0,en,,';
        $lines[] = 'known@example.org,,,';
        $lines[] = 'not-an-address,,,';
        $lines[] = '"crlf@example.org",en,"fair' . "\r\nline" . '",""';
        $csv = "\xEF\xBB\xBF" . implode("\r\n", $lines) . "\r\n";

        $report = $this->send($admin, 'POST', '/api/admin/newsletter/imports', ['csv' => $csv, 'mode' => 'pending'])->toArray();

        self::assertSame(['pending', 997, 991, 991], [$report['mode'], $report['rows'], $report['created'], $report['waiting'] + $report['mailed']]);
        self::assertSame(['duplicate' => 1, 'role' => 2, 'invalid' => 2, 'known' => 1], $report['reasons']);
        self::assertSame([992, 993, 994, 995, 996, 997], array_column($report['skippedRows'], 'line'));
        self::assertSame(['pending' => 991, 'confirmed' => 0], [
            'pending'   => (int) self::db()->fetchOne("SELECT COUNT(*) FROM newsletter_subscriber WHERE status = 'pending' AND email <> 'known@example.org'"),
            'confirmed' => (int) self::db()->fetchOne("SELECT COUNT(*) FROM newsletter_subscriber WHERE status = 'confirmed'"),
        ]);
        self::assertSame('source: fair line; proof: ', self::db()->fetchOne("SELECT c.evidence FROM newsletter_consent c JOIN newsletter_subscriber s ON s.id = c.subscriber_id WHERE s.email = 'crlf@example.org'"), 'CRLF inside a cell became a space.');
        self::assertSame(['requested'], self::db()->fetchFirstColumn("SELECT DISTINCT c.event FROM newsletter_consent c JOIN newsletter_subscriber s ON s.id = c.subscriber_id WHERE s.email LIKE 'person%'"));

        // A confirmed import needs the attestation and per-row evidence; rows without it are skipped and listed.
        $refused = $this->send($admin, 'POST', '/api/admin/newsletter/imports', ['csv' => "email,consented_at,source\nold@example.org,2025-01-01,fair\n", 'mode' => 'confirmed']);
        self::assertSame(422, $refused->getStatusCode());
        $csv = "email,consented_at,source,evidence\nold@example.org,2025-01-01,fair,form 7\nfuture@example.org,2999-01-01,fair,x\nnosource@example.org,2025-01-01,,x\nformula@example.org,2025-01-01,=HYPERLINK(1),\n";
        $report = $this->send($admin, 'POST', '/api/admin/newsletter/imports', ['csv' => $csv, 'mode' => 'confirmed', 'attestation' => 'I hold the written consent of these people.'])->toArray();
        self::assertSame([2, ['no_evidence' => 2]], [$report['created'], $report['reasons']]);
        self::assertSame(['confirmed', 'imported'], [self::db()->fetchOne("SELECT status FROM newsletter_subscriber WHERE email = 'old@example.org'"), self::db()->fetchOne("SELECT c.event FROM newsletter_consent c JOIN newsletter_subscriber s ON s.id = c.subscriber_id WHERE s.email = 'old@example.org'")]);
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_subscriber WHERE name IS NOT NULL'), 'Both legacy import modes keep names null.');
        self::assertSame(422, $this->send($admin, 'POST', '/api/admin/newsletter/imports', ['csv' => "name\nx\n", 'mode' => 'pending'])->getStatusCode(), 'A file without an email column is refused.');
    }

    /** @return iterable<string, array{string}> */
    public static function importModes(): iterable
    {
        yield 'pending' => ['pending'];

        yield 'attested confirmed' => ['confirmed'];
    }

    #[DataProvider('importModes')]
    public function testOptionalImportNamesAreValidatedBeforeCleaningWithoutChangingConsentOrMail(string $mode): void
    {
        $this->seedPerson('known@example.org', name: 'Existing Owner');
        $admin = $this->signedIn(Profile::Admin);
        $valid = [
            ''                           => null, ' ' => null, " \u{2003}E\u{0301}lodie\u{00a0} " => 'Élodie',
            str_repeat('é', 120)         => str_repeat('é', 120), 'Lee, "Example"' => 'Lee, "Example"',
            '=Name'                      => '=Name', '@Name' => '@Name',
            "'=Name"                     => "'=Name",
            str_repeat("e\u{0301}", 120) => str_repeat('é', 120),
            '=' . str_repeat('N', 119)   => '=' . str_repeat('N', 119),
        ];
        $invalid = [str_repeat('é', 121), str_repeat('é', 513)];

        foreach (["\n", "\r", "\r\n", "\t", "\0", "\x1f", "\x7f", "\u{2028}", "\u{200b}"] as $control) {
            $invalid[] = 'Rejected Name Canary' . $control;
        }
        // Quote the raw cells, including embedded controls: do not use the export's neutralisation here.
        $csv = " EMAIL , Name ,locale,consented_at,source,evidence\r\n";
        $names = [];

        foreach (array_keys($valid) as $index => $raw) {
            $email = 'named' . $index . '@example.org';
            $csv .= $email . ',"' . str_replace('"', '""', $raw) . '",de,2025-01-01,fair,form 7' . "\r\n";
            $names[$email] = $valid[$raw];
        }
        $privateNames = $names;

        foreach ($invalid as $index => $raw) {
            $csv .= 'invalid' . $index . '@example.org,"' . $raw . '",de,2025-01-01,fair,form 7' . "\r\n";
            $privateNames['invalid' . $index] = $raw;
        }
        $csv .= "known@example.org,Replacement Name,de,2025-01-01,fair,form 7\r\n";
        $csv .= "NAMED2@example.org,Replacement Name,de,2025-01-01,fair,form 7\r\n";
        $report = $this->send($admin, 'POST', '/api/admin/newsletter/imports', ['csv' => $csv, 'mode' => $mode, 'attestation' => 'Written consent at the fair.'])->toArray();
        $count = \count($valid);
        self::assertSame([$mode, $count + \count($invalid) + 2, $count, 'pending' === $mode ? $count : 0, 0], [$report['mode'], $report['rows'], $report['created'], $report['mailed'], $report['waiting']]);
        self::assertSame(['invalid_name' => \count($invalid), 'known' => 1, 'duplicate' => 1], $report['reasons']);
        self::assertSame(\count($invalid) + 2, $report['skipped']);
        self::assertSame(array_map(static fn (int $line): array => ['line' => $line, 'reason' => 'invalid_name'], range($count + 2, $count + \count($invalid) + 1)), \array_slice($report['skippedRows'], 0, \count($invalid)));
        $stored = self::db()->fetchAllAssociative("SELECT email, name, status, locale, confirmed_at FROM newsletter_subscriber WHERE email LIKE 'named%' ORDER BY email");
        self::assertCount($count, $stored);

        foreach ($stored as $row) {
            self::assertSame($names[$row['email']], $row['name']);
            self::assertSame([$mode, 'de', 'confirmed' === $mode], [$row['status'], $row['locale'], null !== $row['confirmed_at']]);
        }
        self::assertSame('Existing Owner', self::db()->fetchOne("SELECT name FROM newsletter_subscriber WHERE email = 'known@example.org'"));
        self::assertSame(0, (int) self::db()->fetchOne("SELECT COUNT(*) FROM newsletter_subscriber WHERE email LIKE 'invalid%'"));
        self::assertSame($count + 1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_consent'), 'Invalid, known and duplicate rows create no consent.');
        self::assertSame('confirmed' === $mode ? 0 : $count, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_intent'), 'Skipped rows never prepare mail; attested imports do not mail.');
        $consents = self::db()->fetchAllAssociative("SELECT c.event, c.source, c.evidence, c.text_version FROM newsletter_consent c JOIN newsletter_subscriber s ON s.id = c.subscriber_id WHERE s.email LIKE 'named%'");

        foreach ($consents as $consent) {
            self::assertSame([
                'event'        => 'confirmed' === $mode ? 'imported' : 'requested', 'source' => 'import',
                'evidence'     => ('confirmed' === $mode ? 'attested: Written consent at the fair.; ' : '') . 'source: fair; proof: form 7',
                'text_version' => hash('sha256', 'confirmed' === $mode ? 'Written consent at the fair.' : 'import'),
            ], $consent);
        }
        $channels = json_encode([$report, self::db()->fetchAllAssociative('SELECT * FROM mail_intent')], \JSON_THROW_ON_ERROR|\JSON_UNESCAPED_UNICODE);

        foreach ([...array_filter(array_values($valid)), ...$invalid] as $name) {
            self::assertStringNotContainsString(json_encode($name, \JSON_THROW_ON_ERROR|\JSON_UNESCAPED_UNICODE), $channels);
        }
        $this->assertExportJournal('newsletter_import', ['actor', 'created', 'event', 'mode', 'rows', 'skipped'], array_merge($privateNames, ['cleaned' => 'Rejected Name Canary']));

        // Consume the real export: formulas are protected, and reimport preserves the apostrophe as literal text.
        $export = $admin->request('GET', '/api/admin/newsletter/export.csv')->getContent();
        $cells = array_map(static fn (string $line): array => str_getcsv($line, ',', '"', ''), explode("\r\n", rtrim($export, "\r\n")));
        $header = array_shift($cells);
        self::assertIsArray($header);
        $nameColumn = array_search('name', $header, true);
        self::assertIsInt($nameColumn);
        $exported = [];

        foreach ($cells as $row) {
            self::assertIsString($row[0]);
            self::assertIsString($row[$nameColumn]);
            $exported[$row[0]] = $row[$nameColumn];
        }

        foreach ($names as $email => $name) {
            self::assertSame(null === $name ? '' : (str_contains('=+-@', $name[0]) ? "'" . $name : $name), $exported[$email]);
        }
        $protected = $exported['named5@example.org'];
        self::assertSame("'=Name", $protected);
        $again = $this->send($admin, 'POST', '/api/admin/newsletter/imports', ['csv' => "email,name\nroundtrip@example.org," . $protected . "\n", 'mode' => 'pending'])->toArray();
        self::assertSame(1, $again['created']);
        self::assertSame($protected, self::db()->fetchOne("SELECT name FROM newsletter_subscriber WHERE email = 'roundtrip@example.org'"));
        $tooLong = $exported['named9@example.org'];
        self::assertSame(121, mb_strlen($tooLong));
        $again = $this->send($admin, 'POST', '/api/admin/newsletter/imports', ['csv' => "email,name\nlong-roundtrip@example.org," . $tooLong . "\n", 'mode' => 'pending'])->toArray();
        self::assertSame([0, ['invalid_name' => 1]], [$again['created'], $again['reasons']]);
        self::assertSame(0, (int) self::db()->fetchOne("SELECT COUNT(*) FROM newsletter_subscriber WHERE email = 'long-roundtrip@example.org'"));
    }

    public function testExportNeutralisesFormulaCellsAndTheAccessExportAndErasureTouchOnlyThePerson(): void
    {
        $admin = $this->signedIn(Profile::Admin);
        $this->send($admin, 'POST', '/api/admin/newsletter/imports', ['csv' => "email,source,evidence\nada@example.org,fair,form 7\nbob@example.org,fair,\n", 'mode' => 'pending']);
        $ada = (string) self::db()->fetchOne("SELECT id FROM newsletter_subscriber WHERE email = 'ada@example.org'");
        $name = 'Erasure Canary 1705';
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $subscriber = $em->find(Subscriber::class, $ada);
        self::assertInstanceOf(Subscriber::class, $subscriber);
        $subscriber->changeName($name);
        $em->flush();
        $names = ['ada@example.org' => $name, 'bob@example.org' => null, 'unicode@example.org' => 'Łucja 李, "Zoë" <b>{{ x }}</b>'];

        foreach (['=', '+', '-', '@'] as $index => $prefix) {
            $names['formula' . $index . '@example.org'] = $prefix . 'Formula Canary 1705';
        }

        foreach (array_slice($names, 2, null, true) as $email => $value) {
            $this->seedPerson($email, name: $value);
        }
        // Older writers can bypass today's name rule: protect these stored values at the CSV boundary too.
        $protected = [];

        foreach (["\t=x", "\r=x", "\n=x", "\u{200c}=x", "\u{00a0}+x", "\u{0301}@x", "\x0B=x", "\x01=x"] as $index => $value) {
            $email = 'legacy' . $index . '@example.org';
            $id = $this->seedPerson($email);
            self::db()->executeStatement('UPDATE newsletter_subscriber SET name = ? WHERE id = ?', [$value, $id]);
            $names[$email] = $value;
            $protected[$email] = true;
        }
        $others = self::db()->fetchAllAssociative('SELECT * FROM newsletter_subscriber WHERE id <> ? ORDER BY id', [$ada]);
        // Evidence from any older source may start like a formula: the export must never pass that on.
        self::db()->executeStatement('UPDATE newsletter_consent SET evidence = ? WHERE subscriber_id = ?', ["=cmd|' /C calc'!A0", $ada]);

        $csv = $admin->request('GET', '/api/admin/newsletter/export.csv?status=pending');
        self::assertSame(['text/csv; charset=utf-8'], $csv->getHeaders(false)['content-type']);
        self::assertStringContainsString('no-store', $csv->getHeaders(false)['cache-control'][0]);
        self::assertSame(['attachment; filename="newsletter-subscribers.csv"'], $csv->getHeaders(false)['content-disposition']);
        $lines = explode("\r\n", rtrim($csv->getContent(), "\r\n"));
        $cells = array_map(static fn (string $line): array => str_getcsv($line, ',', '"', ''), $lines);
        $header = array_shift($cells);
        self::assertSame(['email', 'status', 'locale', 'created_at', 'confirmed_at', 'unsubscribed_at', 'consent_events', 'consent_source', 'consent_evidence', 'lists', 'name'], $header);
        self::assertCount(\count($names), $cells);
        $exported = [];

        foreach ($cells as $row) {
            self::assertCount(\count($header), $row, 'Every CSV row aligns with the header.');
            self::assertIsString($row[0]);
            $exported[$row[0]] = array_combine($header, $row);
        }

        foreach ($names as $email => $value) {
            $expected = null === $value ? '' : (isset($protected[$email]) || str_contains('=+-@', $value[0]) ? "'" . $value : $value);
            self::assertSame($expected, $exported[$email]['name']);
        }
        self::assertStringContainsString("\"'=cmd|' /C calc'!A0\"", $csv->getContent());
        self::assertDoesNotMatchRegularExpression('/(?:^|,)"[=+@\t-]/m', $csv->getContent(), 'No cell starts with a formula character.');
        $this->assertExportJournal('newsletter_export', ['actor', 'event', 'filter', 'rows'], $names);

        foreach ($names as $email => $value) {
            $id = (string) self::db()->fetchOne('SELECT id FROM newsletter_subscriber WHERE email = ?', [$email]);
            $path = '/api/admin/newsletter/subscribers/' . $id;
            $detail = $admin->request('GET', $path);
            self::assertSame($value, $detail->toArray()['subscriber']['name']);
            self::assertStringContainsString('no-store', $detail->getHeaders(false)['cache-control'][0]);
            $download = $admin->request('GET', $path . '/export');
            self::assertSame($value, $download->toArray()['subscriber']['name'], 'JSON keeps the literal name, including formula prefixes and markup.');
            self::assertStringContainsString('no-store', $download->getHeaders(false)['cache-control'][0]);
            self::assertSame(['attachment; filename="subscriber-' . $id . '.json"'], $download->getHeaders(false)['content-disposition']);
            $this->assertExportJournal('newsletter_access_export', ['actor', 'event', 'subscriber'], $names);
        }

        $access = $admin->request('GET', '/api/admin/newsletter/subscribers/' . $ada . '/export')->toArray();
        self::assertSame(['ada@example.org', ['requested'], 'queued'], [$access['subscriber']['email'], array_column($access['consents'], 'event'), $access['mails'][0]['delivery']]);
        self::assertStringNotContainsString('bob@example.org', json_encode($access, \JSON_THROW_ON_ERROR));

        self::assertSame(204, $this->send($admin, 'POST', '/api/admin/newsletter/subscribers/' . $ada . '/trash')->getStatusCode());
        self::assertSame(204, $this->send($admin, 'DELETE', '/api/admin/newsletter/subscribers/' . $ada)->getStatusCode());
        self::assertSame(404, $this->send($admin, 'DELETE', '/api/admin/newsletter/subscribers/' . $ada)->getStatusCode(), 'An unknown id is 404.');
        $hash = self::getContainer()->get(NewsletterTokens::class)->addressHash('ada@example.org');
        self::assertSame($others, self::db()->fetchAllAssociative('SELECT * FROM newsletter_subscriber ORDER BY id'), 'Unrelated people, including their names, remain unchanged.');
        self::assertSame([$hash], self::db()->fetchFirstColumn('SELECT address_hash FROM newsletter_erasure'));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_consent WHERE subscriber_id = ?', [$ada]));
        self::assertSame(0, (int) self::db()->fetchOne("SELECT COUNT(*) FROM mail_intent WHERE address = 'ada@example.org'"));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_subscriber WHERE id = ?', [$ada]));
        self::assertStringNotContainsString($name, json_encode(self::db()->fetchAllAssociative('SELECT * FROM mail_intent'), \JSON_THROW_ON_ERROR));
        $ledger = file_get_contents(self::getContainer()->get(NewsletterErasureLedger::class)->livePath());
        self::assertNotFalse($ledger);
        self::assertStringContainsString($ada, $ledger);
        self::assertStringNotContainsString($name, $ledger);
        $again = $this->send($admin, 'POST', '/api/admin/newsletter/imports', ['csv' => "email\nada@example.org\n", 'mode' => 'pending'])->toArray();
        self::assertSame(['erased' => 1], $again['reasons'], 'An erased address is not re-imported by accident.');
    }

    /** One pending subscriber with a requested consent record, made the way the public form makes it. */
    private function seedPerson(string $email, string $locale = 'en', ?string $name = null): string
    {
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $id = '0190' . substr(md5($email), 0, 4) . '-0000-7000-8000-' . substr(md5($email), 4, 12);
        self::db()->insert('newsletter_subscriber', ['id' => $id, 'email' => $email, 'locale' => $locale, 'text_version' => 'v', 'status' => 'pending', 'mails_sent' => 0, 'created_at' => '2026-11-01 10:00:00']);
        self::db()->insert('newsletter_consent', ['id' => substr_replace($id, '1', 0, 1), 'subscriber_id' => $id, 'purpose' => 'newsletter', 'event' => 'requested', 'text_version' => 'v', 'locale' => $locale, 'source' => 'form', 'occurred_at' => '2026-11-01 10:00:00']);
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $subscriber = $em->find(Subscriber::class, $id);
        self::assertInstanceOf(Subscriber::class, $subscriber);
        $subscriber->changeName($name);
        $em->flush();

        return $id;
    }

    /**
     * @param list<string>               $keys
     * @param array<string, string|null> $names
     */
    private function assertExportJournal(string $event, array $keys, array $names): void
    {
        $handler = self::getContainer()->get('monolog.handler.main');
        self::assertInstanceOf(TestHandler::class, $handler);
        $records = $handler->getRecords();
        $exports = array_values(array_filter($records, static fn (\Monolog\LogRecord $record): bool => ($record->context['event'] ?? null) === $event));
        self::assertCount(1, $exports);
        $actual = array_keys($exports[0]->context);
        sort($actual);
        self::assertSame($keys, $actual, 'Audit context contains only the existing IDs, filter and count.');

        foreach (array_filter($names, static fn (?string $value): bool => null !== $value) as $value) {
            $encoded = json_encode($value, \JSON_THROW_ON_ERROR|\JSON_UNESCAPED_UNICODE);
            self::assertStringNotContainsString($encoded, json_encode($records, \JSON_THROW_ON_ERROR|\JSON_UNESCAPED_UNICODE));
        }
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
