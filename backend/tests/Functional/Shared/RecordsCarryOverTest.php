<?php

declare(strict_types=1);

namespace App\Tests\Functional\Shared;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Contact\Infrastructure\Retention\FilesystemContactDeletionLedger;
use App\Core\Content\Infrastructure\Persistence\CarriedAddresses;
use App\Core\Customers\Application\Person\ManagePeople;
use App\Core\Customers\Infrastructure\Persistence\CarriedCustomers;
use App\Core\Fixtures\DemoBackup;
use App\Core\Identity\Application\ReplayAccountErasures;
use App\Core\Identity\Application\StaffAccess;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Infrastructure\Retention\FilesystemAccountErasureLedger;
use App\Core\Newsletter\Application\EraseSubscriber;
use App\Core\Shared\Application\Records\AddressSource;
use App\Core\Shared\Application\Records\RecordReferences;
use App\Core\Shared\Application\Records\RecordReport;
use App\Core\Shared\Application\Records\RecordTable;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Infrastructure\Records\LeftBehind;
use App\Core\Shared\Presentation\Console\ImportRecordsCommand;
use App\Core\Site\Application\NavigationStore;
use App\Core\Site\Application\PageStore;
use App\Core\Site\Domain\NavigationEntry;
use App\Core\Site\Infrastructure\Persistence\ManagedPageAddresses;
use App\Tests\Support\CarryOver;
use App\Tests\Support\FixtureMedia;
use App\Tests\Support\ManagedPageFixtures;
use App\Tests\Support\RecordingDemoBackup;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Uid\Uuid;

/** Records of a live site survive the rebuild (#2600, docs/records-carry-over.md). "Rebuild" here empties the tables and seeds them again. */
#[Group('critical')]
final class RecordsCarryOverTest extends ApiTestCase
{
    use CarryOver;
    use ManagedPageFixtures;
    use FixtureMedia;
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = false;

    public function testEveryColumnOfEveryKindArrivesAndPrivateFilesToo(): void
    {
        $this->empty();
        $staff = Uuid::v7()->toRfc4122();
        [$customer, $person] = [Uuid::v7()->toRfc4122(), Uuid::v7()->toRfc4122()];
        $address = Uuid::v7()->toRfc4122();
        $mail = Uuid::v7()->toRfc4122();
        $attachment = Uuid::v7()->toRfc4122();
        $special = [
            'app_user'            => ['id' => $staff, 'profiles' => '["ROLE_ADMIN"]', 'status' => 'active'],
            'reset_mail_record'   => ['user_id' => $staff, 'entry' => 'admin'],
            'customer'            => ['id' => $customer, 'status' => 'active', 'default_billing_address_id' => null, 'default_shipping_address_id' => null, 'main_person_id' => null],
            'customer_person'     => ['id' => $person, 'customer_id' => $customer],
            'customer_contact'    => ['customer_id' => $customer, 'person_id' => $person],
            'customer_address'    => ['id' => $address, 'customer_id' => $customer],
            'customer_account'    => ['person_id' => $person, 'status' => 'active'],
            'contact_attachment'  => ['id' => $attachment],
            'settings'            => ['id' => 1, 'default_share_image' => null, 'blog_view' => 'grid'],
            'operators'           => ['id' => 1],
            'module_state'        => ['module_id' => 'contact'],
            'module_settings'     => ['module' => 'contact'],
            'mail_intent'         => ['id' => $mail, 'status' => 'accepted', 'snapshot_path' => '2031/03/' . $mail . '.eml'],
            'mail_archive'        => ['status' => 'stored'],
            'newsletter_campaign' => ['status' => 'sent'],
            'post_comment'        => ['author_kind' => 'guest'],
            'legal_revision'      => ['live' => 1],
        ];
        $tables = array_filter($this->tables(), static fn (RecordTable $table): bool => !$table->helper);

        foreach (array_keys($tables) as $name) {
            self::sample(self::db(), $name, $special[$name] ?? []);
        }
        self::db()->update('customer', ['default_billing_address_id' => $address, 'main_person_id' => $person], ['id' => $customer]);
        $files = ['mail/2031/03/' . $mail . '.eml' => 'mail', 'mail/2031/03/' . $mail . '.eml.json' => '{}', 'attachments/' . $attachment => str_repeat("\0a", 300000)];

        foreach ($files as $path => $bytes) {
            new Filesystem()->dumpFile($this->root . '/' . $path, $bytes);
        }
        $before = $this->rows($tables);
        $export = $this->export();
        self::assertSame(array_fill_keys(array_keys($tables), 1), array_intersect_key($export->counts(), $tables), 'one row of every carried table');
        self::assertSame([['app_user', 1, 1], ['reset_mail_record', 1, 1], ['customer', 1, 1], ['customer_person', 1, 1], ['customer_address', 1, 1], ['customer_account', 1, 1], ['contact_attachment', 1, 1]], array_map(static fn (array $row): array => [$row['table'], $row['database'], $row['file']], $export->filtered));
        self::assertSame(0600, fileperms((string) $export->path) & 0777);

        $this->rebuild();
        $trial = $this->import((string) $export->path, dryRun: true);
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM contact_request'), 'a dry run leaves nothing');
        self::assertFileDoesNotExist($this->root . '/attachments/' . $attachment);
        $import = $this->import((string) $export->path);

        $after = $this->rows($tables);

        foreach ($tables as $name => $table) {
            // Where the seed has rows of its own, the old row stands among them.
            self::assertSame($before[$name], [] === $table->replaces ? $after[$name] : array_values(array_filter($after[$name], static fn (array $row): bool => $row === $before[$name][0])), $name);
        }
        self::assertSame([$address, $person], self::db()->fetchNumeric('SELECT default_billing_address_id, main_person_id FROM customer'));
        self::assertSame($export->counts(), $import->counts());
        self::assertSame($import->tables, $trial->tables, 'a dry run counts what the import writes');
        self::assertEquals(['contact-attachments' => ['read' => 1, 'written' => 1, 'missing' => []], 'mail' => ['read' => 2, 'written' => 2, 'missing' => []]], $import->files);
        self::assertSame('3.9.0', $import->origin['release'] ?? null);

        foreach ($files as $path => $bytes) {
            self::assertSame($bytes, file_get_contents($this->root . '/' . $path), $path);
            self::assertSame(0600, fileperms($this->root . '/' . $path) & 0777, $path);
        }
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM messenger_messages'), 'an import queues nothing');
    }

    public function testNumbersAndFunctionsSurviveTheMoveOnlyIntoAFreshRegister(): void
    {
        $this->empty();
        $db = self::db();
        $company = self::customerSample('orders@example.org', person: ['job_function' => 'Sales'], customer: ['kind' => 'company', 'company_name' => 'Example Ltd'])['customer'];
        self::sample($db, 'customer_person', ['customer_id' => $company, 'email' => null, 'job_function' => 'Purchasing', 'locale' => 'en', 'profile_source' => 'staff']);
        $db->executeStatement("UPDATE customer_number SET owner_id = NULL, origin = NULL WHERE issued = '10001'");
        $db->insert('customer_number', ['issued' => 'AC-42', 'origin' => 'record', 'owner_id' => $company]);
        $db->insert('customer_number_change', ['previous_number' => '10001', 'next_number' => 'AC-42', 'origin' => 'record', 'owner_id' => $company, 'changed_at' => '2031-02-01 10:00:00']);
        $path = (string) $this->export()->path;
        $this->rebuild();
        $db->insert('customer_number', ['issued' => 'AC-42']);

        try {
            $this->import($path);
            self::fail('A retired number cannot be taken.');
        } catch (\App\Core\Shared\Application\Records\RecordsRefused $error) {
            self::assertStringContainsString('customer_number', $error->getMessage());
        }
        self::assertNull($db->fetchOne("SELECT owner_id FROM customer_number WHERE issued = 'AC-42'"));
        $this->rebuild();
        $this->import($path, true);
        self::assertSame([], $db->fetchFirstColumn('SELECT issued FROM customer_number'));
        $this->import($path);
        $assignments = $db->fetchAllKeyValue('SELECT issued, owner_id FROM customer_number');
        ksort($assignments, \SORT_STRING);
        self::assertSame(['10001' => null, 'AC-42' => $company], $assignments);
        self::assertEqualsCanonicalizing(['Purchasing', 'Sales'], $db->fetchFirstColumn('SELECT job_function FROM customer_person'));
        self::assertSame('AC-42', $db->fetchOne('SELECT next_number FROM customer_number_change'));
        $next = self::customerSample('next@example.org')['customer'];
        self::assertSame('10002', $db->fetchOne('SELECT issued FROM customer_number WHERE owner_id = ?', [$next]));
    }

    public function testAStaffMemberSignsInWithTheOldPasswordAndCustomersBecomePersons(): void
    {
        $this->empty();
        $anna = self::staff('anna@example.org', profiles: [Profile::Contact]);
        self::db()->update('app_user', ['display_name' => "A\u{030A}berg"], ['id' => $anna]);
        $both = self::staff('both@example.org', profiles: [Profile::Editorial, Profile::Customer]);
        $kim = self::staff('kim@example.org', profiles: [Profile::Customer]);
        $blocked = self::staff('blocked@example.org', 'deactivated', [Profile::Customer]);
        self::db()->update('app_user', ['registered_at' => '2031-02-01 10:00:00'], ['id' => self::staff('unconfirmed@example.org', 'pending', [Profile::Customer])]);
        self::db()->update('app_user', ['display_name' => 'Kim Example'], ['id' => $kim]);

        foreach ([$both, $kim] as $user) {
            self::db()->insert('legacy_customer', ['user_id' => $user, 'revision' => 'r1']);
            $address = self::sample(self::db(), 'legacy_customer_address', ['user_id' => $user, 'postal' => '{"name":"Kim Example","street":"Main Street 1","city":"Dormagen"}']);
            self::db()->update('legacy_customer', ['default_id' => $address['id']], ['user_id' => $user]);
        }
        $legacyNumbers = self::db()->fetchAllKeyValue("SELECT owner_id, issued FROM customer_number WHERE origin = 'legacy'");
        $comment = self::sample(self::db(), 'post_comment', ['author_kind' => 'customer', 'account_id' => $both]);
        $export = $this->export();
        self::assertContains(['table' => 'app_user', 'count' => 1, 'reason' => 'sign-ups of customers who never confirmed their address'], $export->left);

        $this->rebuild();
        $this->import((string) $export->path);

        self::assertSame('Åberg', self::db()->fetchOne('SELECT display_name FROM app_user WHERE id = ?', [$anna]));
        self::assertSame([$anna => '["ROLE_CONTACT"]', $both => '["ROLE_EDITORIAL"]'], self::db()->fetchAllKeyValue('SELECT id, profiles FROM app_user ORDER BY email'));
        $people = array_column(self::db()->fetchAllAssociative('SELECT p.id, p.customer_id, p.email, p.last_name, c.kind, c.status, c.default_billing_address_id, c.default_shipping_address_id FROM customer c JOIN customer_person p ON p.id = c.main_person_id AND p.customer_id = c.id'), null, 'email');
        self::assertEqualsCanonicalizing(['both@example.org', 'kim@example.org', 'blocked@example.org'], array_keys($people), 'an unconfirmed sign-up stays behind');
        self::assertSame([$kim, 'Kim Example', 'active'], [$people['kim@example.org']['id'], $people['kim@example.org']['last_name'], $people['kim@example.org']['status']]);

        foreach ([$both => 'both', $kim => 'kim', $blocked => 'blocked'] as $old => $name) {
            self::assertSame($legacyNumbers[$old], self::db()->fetchOne("SELECT issued FROM customer_number WHERE origin = 'record' AND owner_id = ?", [$people[$name . '@example.org']['customer_id']]));
        }
        self::assertSame([$blocked, 'trash'], [$people['blocked@example.org']['id'], $people['blocked@example.org']['status']], 'a blocked customer cannot register again');
        self::assertNotSame($both, $people['both@example.org']['id'], 'staff and customer have different ids');
        self::assertSame(['person'], array_values(array_unique(array_column($people, 'kind'))));
        self::assertSame([], array_intersect(array_column($people, 'customer_id'), [$both, $kim, $blocked, ...array_column($people, 'id')]), 'No customer has the id of a person (R-31-118).');
        self::assertSame(RecordReferences::customerIdOf($kim), $people['kim@example.org']['customer_id'], 'A second import finds the same customer.');
        self::assertSame($people['both@example.org']['id'], self::db()->fetchOne('SELECT account_id FROM post_comment WHERE id = ?', [$comment['id']]));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer_account'), 'customers register again');

        foreach (['both@example.org', 'kim@example.org'] as $email) {
            $address = self::db()->fetchAssociative('SELECT id, postal FROM customer_address WHERE customer_id = ?', [$people[$email]['customer_id']]);
            self::assertIsArray($address);
            self::assertSame(['firstName' => '', 'lastName' => 'Kim Example', 'street' => 'Main Street 1', 'city' => 'Dormagen'], json_decode((string) $address['postal'], true));
            self::assertSame([$address['id'], $address['id']], [$people[$email]['default_billing_address_id'], $people[$email]['default_shipping_address_id']]);
        }
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $account = $client->request('POST', '/api/login', ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'json' => self::credentials('anna@example.org')])->toArray();
        self::assertSame([$anna, ['ROLE_CONTACT']], [$account['id'], $account['profiles']]);
    }

    /**
     * A post of the old model comes from two sources, under its own id and under the id of its page (#2743). Both rows have work to do,
     * because a comment can name either, but the operator reads what became of an address once.
     */
    /** The messages about an address exclude each other, in whatever order the rows of the old site come. */
    #[TestWith([false])]
    #[TestWith([true])]
    public function testTheReportNamesEachAddressOnce(bool $reversed): void
    {
        $post = static fn (string $owner, string $current, string ...$former): array => ['owner' => $owner, 'locale' => 'de', 'post' => true, 'current' => $current, 'former' => array_values($former)];
        $rows = [];

        for ($number = 1; $number <= 7; ++$number) {
            $rows[] = $post('post-' . $number, 'blog/gone-' . $number, 'blog/old-' . $number);
            $rows[] = $post('page-' . $number, 'blog/gone-' . $number, 'blog/old-' . $number);
        }
        $rows = [
            ...$rows,
            // Its listing got another name: one source calls the address one of today, the other a former one.
            $post('post-moved', 'blog/moved'), $post('page-moved', 'news/moved', 'blog/moved'),
            // Two posts of the new site end with this name, so only the second row finds the right one; the first address redirects then.
            $post('post-found', 'blog/found', 'blog/found-old'), $post('page-found', 'news/found', 'blog/found', 'blog/found-old'),
            $post('post-taken', 'news/kept', 'blog/used'), $post('page-taken', 'news/kept', 'blog/used'),
            // A page that is gone had these addresses as well: one redirects to another page of the new site, the other one again.
            $post('page-kept', 'news/kept', 'blog/claimed', 'blog/again'), $post('page-lost', 'blog/lost', 'blog/claimed', 'blog/again'),
        ];

        if ($reversed) {
            $rows = array_reverse($rows);
        }
        $source = new readonly class($rows) implements AddressSource {
            /** @param list<array{owner: string, locale: string, post: bool, current: ?string, former: list<string>}> $rows */
            public function __construct(private array $rows)
            {
            }

            public function addresses(): iterable
            {
                yield from $this->rows;
            }
        };
        $this->empty();
        $path = (string) $this->exporter(new CarriedAddresses(self::db(), [$source]))->export(false)->path;
        $this->rebuild();
        $found = $this->page('post', 'news/found', [], 'found');
        $this->page('post', 'events/found', [], 'found');
        $kept = $this->page('post', 'news/kept', [], 'kept');
        $used = $this->page('page', 'blog/used', ['blog/claimed']);
        $output = new CommandTester(new ImportRecordsCommand($this->importer(new CarriedAddresses(self::db(), [$source]))));

        self::assertSame(0, $output->execute(['file' => $path]), $output->getDisplay());
        $lines = array_map(trim(...), explode("\n", $output->getDisplay()));
        $named = [];
        $message = '';

        foreach ($lines as $line) {
            if (str_starts_with($line, '/de/')) {
                $named[$message][] = $line;
            } else {
                $message = $line;
            }
        }
        $named = array_map(static function (array $addresses): array {
            sort($addresses);

            return $addresses;
        }, $named);
        self::assertEquals([
            CarriedAddresses::DEAD . ': 10'     => ['/de/blog/gone-1', '/de/blog/gone-2', '/de/blog/gone-3', '/de/blog/gone-4', '/de/blog/gone-5', '/de/blog/gone-6', '/de/blog/gone-7', '/de/blog/lost', '/de/blog/moved', '/de/news/moved'],
            CarriedAddresses::UNMATCHED . ': 7' => ['/de/blog/old-1', '/de/blog/old-2', '/de/blog/old-3', '/de/blog/old-4', '/de/blog/old-5', '/de/blog/old-6', '/de/blog/old-7'],
            CarriedAddresses::TAKEN . ': 2'     => ['/de/blog/claimed', '/de/blog/used'],
        ], $named);
        self::assertContains(CarriedAddresses::CARRIED . ': 3', $lines);
        self::assertSame(
            ['blog/again' => $kept, 'blog/claimed' => $used, 'blog/found' => $found, 'blog/found-old' => $found],
            self::db()->fetchAllKeyValue('SELECT path, page_id FROM page_path WHERE current = FALSE ORDER BY path'),
        );
        self::assertSame([$used, $kept], self::db()->fetchFirstColumn("SELECT page_id FROM page_path WHERE path IN ('blog/used', 'news/kept') ORDER BY path"));
    }

    public function testCommentsPicturesAndFormerAddressesFindTheNewPages(): void
    {
        $this->empty();
        $renamed = $this->page('page', 'services', ['leistungen-alt', 'angebot']);
        $restored = $this->page('page', 'about-us', ['about', 'team-alt']);
        $gone = $this->page('page', 'party', ['summer-party']);
        $post = $this->page('post', 'blog/hello', ['blog/hallo']);
        $this->page('post', 'blog/hello-en', [], locale: 'en', of: $post);
        $this->group('magazin', ['themen', 'magazin-alt']);
        $this->group('verschwunden', ['auch-weg']);
        // A post of the old model: only its slug is stored, the address was always below /blog.
        self::sample(self::db(), 'blog_post_translation', ['post_id' => $old = Uuid::v7()->toRfc4122(), 'locale' => 'de', 'slug' => 'neu']);

        foreach (['neu', 'alt'] as $slug) {
            self::sample(self::db(), 'public_address', ['scope' => 'post', 'locale' => 'de', 'path' => $slug, 'owner' => $old, 'content_id' => $old]);
        }
        // Since #2661 every published post has a place below its listing, and the address visitors know is the one of that place.
        self::sample(self::db(), 'blog_post', ['id' => $old, 'kind' => 'post']);
        self::sample(self::db(), 'public_address', ['scope' => 'page', 'locale' => 'de', 'path' => 'aktuelles/neu', 'content_id' => $old]);
        // A page of the old model with the same last part is no post.
        self::sample(self::db(), 'blog_post', ['id' => $text = Uuid::v7()->toRfc4122(), 'kind' => 'page']);
        self::sample(self::db(), 'public_address', ['scope' => 'page', 'locale' => 'de', 'path' => 'firma/neu', 'content_id' => $text]);
        $picture = self::sample(self::db(), 'media_asset', ['asset_key' => 'summer', 'folder_id' => null]);
        $lost = Uuid::v7()->toRfc4122();
        $campaign = self::sample(self::db(), 'newsletter_campaign', ['status' => 'scheduled', 'content' => '{"de":{"body":"![](media:' . $picture['id'] . ') ![](media:' . $lost . ')"}}']);
        $comment = self::sample(self::db(), 'post_comment', ['post_id' => $post, 'locale' => 'de', 'author_kind' => 'guest']);
        $english = self::sample(self::db(), 'post_comment', ['post_id' => $post, 'locale' => 'en', 'author_kind' => 'guest', 'parent_id' => null]);
        $french = self::sample(self::db(), 'post_comment', ['post_id' => $post, 'locale' => 'fr', 'author_kind' => 'guest', 'parent_id' => $english['id']]);
        $orphan = self::sample(self::db(), 'post_comment', ['post_id' => $gone, 'author_kind' => 'guest']);
        self::sample(self::db(), 'settings', ['id' => 1, 'site_name' => 'Live name', 'default_share_image' => 'not-in-the-set', 'blog_view' => 'grid']);
        self::sample(self::db(), 'module_state', ['module_id' => 'project_gone']);
        $export = $this->export();
        self::assertContains(['table' => 'media_asset', 'count' => 1, 'reason' => 'comes from the content set, with its texts and its public file name'], $export->left);

        $this->rebuild();
        $services = $this->page('page', 'services', ['angebot']);
        $about = $this->page('page', 'about', []);
        $hello = $this->page('post', 'news/hello', [], 'hello');
        self::db()->update('page_translation', ['teaser_caption' => 'From the content set'], ['page_id' => $hello, 'locale' => 'de']);
        $new = $this->page('post', 'news/neu', [], 'neu');
        // The new set uses the English address for a post of its own.
        $other = $this->page('post', 'blog/hello-en', [], locale: 'en');
        $taken = $this->page('page', 'team-alt', []);
        $magazine = $this->group('themen', []);
        $this->seeded(static fn (): int|string => self::db()->update('settings', ['home_page_id' => $services, 'default_share_image' => 'from-the-set'], ['id' => 1]));
        $media = self::sample(self::db(), 'media_asset', ['asset_key' => 'summer', 'folder_id' => null]);
        $import = $this->import((string) $export->path);

        self::assertSame('From the content set', self::db()->fetchOne("SELECT teaser_caption FROM page_translation WHERE page_id = ? AND locale = 'de'", [$hello]));
        $redirects = self::db()->fetchAllKeyValue('SELECT path, COALESCE(page_id, entry_id) FROM page_path WHERE current = FALSE ORDER BY path');
        self::assertSame([
            'about-us'       => $about,
            'aktuelles/neu'  => $new,
            'angebot'        => $services,
            'blog/alt'       => $new,
            'blog/hallo'     => $hello,
            'blog/hello'     => $hello,
            'blog/neu'       => $new,
            'leistungen-alt' => $services,
            'magazin'        => $magazine,
            'magazin-alt'    => $magazine,
        ], $redirects, 'renamed in the admin area, the same in the set, or a post below another listing');
        self::assertSame(2, (int) self::db()->fetchOne('SELECT COUNT(*) FROM page_path WHERE current = FALSE AND page_id IS NULL AND entry_id = ?', [$magazine]), 'a Group owns its addresses through its menu entry');
        self::assertSame($taken, self::db()->fetchOne("SELECT page_id FROM page_path WHERE path = 'team-alt'"), 'an address in use is never overwritten');
        self::assertSame(['count' => 1, 'items' => ['/de/team-alt']], $import->notes[CarriedAddresses::TAKEN]);
        self::assertSame(3, $import->notes[CarriedAddresses::UNMATCHED]['count']);
        self::assertEqualsCanonicalizing(['/de/summer-party', '/de/auch-weg', '/de/firma/neu'], $import->notes[CarriedAddresses::UNMATCHED]['items']);
        self::assertSame(9, $import->notes[CarriedAddresses::CARRIED]['count']);
        self::assertEquals([(string) $comment['id'] => $hello, (string) $english['id'] => $other, (string) $french['id'] => $hello, (string) $orphan['id'] => $gone], self::db()->fetchAllKeyValue('SELECT id, post_id FROM post_comment'));
        self::assertSame(1, $import->notes['Comments whose post is not in the content set (kept in the admin area)']['count']);
        $mailing = self::db()->fetchAssociative('SELECT status, scheduled_at, content FROM newsletter_campaign WHERE id = ?', [$campaign['id']]);
        self::assertSame(['status' => 'draft', 'scheduled_at' => null, 'content' => '{"de":{"body":"![](media:' . $media['id'] . ') ![](media:' . $lost . ')"}}'], $mailing);
        self::assertSame(['site_name' => 'Live name', 'home_page_id' => $services, 'default_share_image' => 'from-the-set'], self::db()->fetchAssociative('SELECT site_name, home_page_id, default_share_image FROM settings'));
        self::assertSame(['project_gone'], $import->notes['Settings of a module that this release does not have']['items']);
        self::assertSame($media['public_name'], self::db()->fetchOne('SELECT public_name FROM media_asset'), 'the public file name is the one of the content set');
        self::assertNotSame($renamed, $restored);
    }

    public function testFormerAddressesOfTheOldPageModelNameTheCurrentOne(): void
    {
        $listing = $this->fixtureListing();
        $gone = Uuid::v7()->toRfc4122();
        $group = self::getContainer()->get(PageStore::class)->run(static fn (): string => self::getContainer()->get(Trees::class)->run('nav:main', static function (): string {
            self::getContainer()->get(PageStore::class)->fence();
            $id = Uuid::v7()->toRfc4122();
            self::getContainer()->get(Trees::class)->insertChild('nav:main', $id);
            self::getContainer()->get(NavigationStore::class)->save(new NavigationEntry($id, ['de' => 'Magazin'], 'group', '', address: ['enabled' => true, 'slugs' => ['de' => ['slug' => 'magazin', 'automatic' => true]], 'mode' => 'overview', 'depth' => 'all_levels']));

            return $id;
        }));

        $post = Uuid::v7()->toRfc4122();
        self::sample(self::db(), 'blog_post', ['id' => $post, 'kind' => 'post', 'trashed' => false]);
        self::sample(self::db(), 'blog_post_translation', ['post_id' => $post, 'locale' => 'de', 'slug' => 'hallo']);
        $placed = $this->fixtureContentPage($post);

        foreach ([[$listing->id, 'aktuelles', null], [$listing->id, 'blog', null], [$gone, 'weg', null], [$group, 'themen', null], [$group, 'magazin', null], [$placed, 'aktuelles/hallo', $post], [$placed, 'blog/hallo', $post]] as [$owner, $path, $content]) {
            self::sample(self::db(), 'public_address', ['scope' => 'page', 'locale' => 'de', 'path' => $path, 'owner' => $owner, 'content_id' => $content]);
        }
        $addresses = array_column(iterator_to_array(self::getContainer()->get(ManagedPageAddresses::class)->addresses(), false), null, 'owner');

        self::assertSame(['owner' => $listing->id, 'locale' => 'de', 'post' => false, 'current' => 'blog', 'former' => ['aktuelles']], $addresses[$listing->id]);
        self::assertSame(['owner' => $gone, 'locale' => 'de', 'post' => false, 'current' => null, 'former' => ['weg']], $addresses[$gone]);
        self::assertSame(['owner' => $group, 'locale' => 'de', 'post' => false, 'current' => 'magazin', 'former' => ['themen']], $addresses[$group], 'a Group stands under the id of its menu entry');
        self::assertSame(['owner' => $placed, 'locale' => 'de', 'post' => true, 'current' => 'blog/hallo', 'former' => ['aktuelles/hallo']], $addresses[$placed], 'the place of a post is known as a post');
    }

    public function testWithdrawnAndErasedPersonsStaySoEvenWithAnOlderFile(): void
    {
        $this->empty();
        $withdrawn = self::sample(self::db(), 'newsletter_subscriber', ['email' => 'withdrawn@example.org', 'status' => 'unsubscribed', 'restoration_status' => null]);
        self::sample(self::db(), 'newsletter_consent', ['subscriber_id' => $withdrawn['id'], 'event' => 'withdrawn']);
        $early = self::sample(self::db(), 'newsletter_subscriber', ['email' => 'early@example.org', 'status' => 'confirmed', 'restoration_status' => null]);
        $late = self::sample(self::db(), 'newsletter_subscriber', ['email' => 'late@example.org', 'status' => 'confirmed', 'restoration_status' => null]);
        $account = self::staff('late-staff@example.org', 'trash');
        // Two customers, one of them also in the team: that person gets a second id, which stands in no log.
        $customer = self::staff('late-customer@example.org', profiles: [Profile::Customer]);
        $both = self::staff('late-both@example.org', profiles: [Profile::Editorial, Profile::Customer]);
        $kept = self::staff('kept@example.org', profiles: [Profile::Customer]);
        $comments = $mails = [];

        foreach (['late-customer@example.org' => $customer, 'late-both@example.org' => $both, 'kept@example.org' => $kept] as $email => $user) {
            self::db()->insert('legacy_customer', ['user_id' => $user, 'revision' => 'r1']);
            self::sample(self::db(), 'legacy_customer_address', ['user_id' => $user, 'postal' => '{"name":"Late Person","city":"Dormagen"}']);
            $comments[$email] = (string) self::sample(self::db(), 'post_comment', ['author_kind' => 'customer', 'account_id' => $user, 'author_name' => 'Late Person', 'locale' => 'en'])['id'];
            self::sample(self::db(), 'mail_suppression', ['address' => $email, 'lifted_at' => null]);
            $mails[$email] = self::sample(self::db(), 'mail_intent', ['occasion' => 'password-reset', 'address' => $email, 'account_owner_id' => null, 'status' => 'accepted', 'snapshot_path' => null]);
            self::sample(self::db(), 'reset_mail_record', ['id' => $mails[$email]['record_id'], 'user_id' => $user, 'entry' => 'admin']);
        }
        $enquiry = self::sample(self::db(), 'contact_request', ['status' => 'new', 'prior_status' => null, 'assignee_id' => null, 'extra' => '{}']);
        self::getContainer()->get(EraseSubscriber::class)->eraseById((string) $early['id'], 'admin');
        $path = (string) $this->export()->path;
        // Erased after the file was written: only the log on the mail volume knows it. The rebuild keeps the log (#2601).
        self::getContainer()->get(EraseSubscriber::class)->eraseById((string) $late['id'], 'admin');

        foreach ([$account, $customer, $both] as $erased) {
            self::getContainer()->get(FilesystemAccountErasureLedger::class)->record($erased, new \DateTimeImmutable('2031-03-02 10:00:00'));
        }
        $deletions = self::getContainer()->get(FilesystemContactDeletionLedger::class);
        $deletions->markCommitted($deletions->beginDeletion((string) $enquiry['id'], new \DateTimeImmutable('2031-03-02 10:00:00')));

        $this->rebuild();
        self::assertSame(2, $this->import($path, dryRun: true)->forgotten, 'the dry run counts them too');
        $import = $this->import($path);

        self::assertSame(2, $import->forgotten);
        self::assertSame(['kept@example.org'], self::db()->fetchFirstColumn('SELECT email FROM customer_person'));
        self::assertSame([RecordReferences::customerIdOf($kept)], self::db()->fetchFirstColumn('SELECT id FROM customer'));
        self::assertSame([RecordReferences::customerIdOf($kept)], self::db()->fetchFirstColumn('SELECT customer_id FROM customer_address'), 'their addresses are gone too');
        $named = self::db()->fetchAllKeyValue('SELECT id, author_name FROM post_comment');
        self::assertSame(['Former customer', 'Former customer', 'Late Person'], array_map(static fn (string $id): mixed => $named[$id], array_values($comments)));
        self::assertSame([$kept], self::db()->fetchFirstColumn('SELECT account_id FROM post_comment WHERE account_id IS NOT NULL'));
        self::assertSame(['kept@example.org'], self::db()->fetchFirstColumn("SELECT address FROM mail_suppression WHERE address LIKE '%@%'"), 'a blocked address stays blocked without its plain text');
        self::assertSame(3, (int) self::db()->fetchOne('SELECT COUNT(*) FROM mail_suppression'));
        self::assertSame(['kept@example.org'], self::db()->fetchFirstColumn("SELECT address FROM mail_intent WHERE address LIKE '%@%'"), 'identity mails of erased persons are anonymised');
        self::assertSame([[$kept, 'person']], self::db()->fetchAllNumeric('SELECT user_id, entry FROM reset_mail_record'), 'The link of the living customer names the customer; those of the erased ones are gone with their mails.');
        self::assertSame(['withdrawn@example.org' => 'unsubscribed'], self::db()->fetchAllKeyValue('SELECT email, status FROM newsletter_subscriber'));
        self::assertSame('withdrawn', self::db()->fetchOne('SELECT event FROM newsletter_consent'));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_user'));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM contact_request'));
        self::assertEquals(['account-erasures.jsonl' => 2, 'deletions.jsonl' => 1, 'newsletter-erasures.jsonl' => 1], $import->replayed);
        self::assertSame([], $import->failedReplays);

        // A new host has no log yet: the file brings it along.
        $log = $this->root . '/mail/newsletter-erasures.jsonl';
        unlink($log);
        $this->rebuild();
        $this->import($path);
        self::assertStringContainsString((string) $early['id'], (string) file_get_contents($log));
        self::assertStringNotContainsString((string) $late['id'], (string) file_get_contents($log));
        self::assertSame(0600, fileperms($log) & 0777);

        // A log of another installation is never mixed with it.
        file_put_contents($log, str_replace((string) $early['id'], Uuid::v7()->toRfc4122(), (string) file_get_contents($log)));
        $this->rebuild();
        $this->assertRefused('does not belong', fn (): RecordReport => $this->import($path));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM newsletter_subscriber'));
    }

    /** @return iterable<string, array{bool, int}> where the account is deleted, and how many customers are there after the second import */
    public static function deletionsOfOneInTwoRoles(): iterable
    {
        yield 'on the old site, staff and customer in one' => [true, 0];

        yield 'on the new site, the staff account alone' => [false, 1];
    }

    #[DataProvider('deletionsOfOneInTwoRoles')]
    public function testTheSameFileAgainKeepsTheCustomerOfAStaffAccountThatWasErased(bool $before, int $customers): void
    {
        $this->empty();
        $both = self::staff('both@example.org', profiles: [Profile::Editorial, Profile::Customer]);
        $second = RecordReferences::secondId($both);
        $path = (string) $this->export()->path;

        if (!$before) {
            $this->rebuild();
            $this->import($path);
            self::assertSame([$both, $second], [self::db()->fetchOne("SELECT id FROM app_user WHERE email = 'both@example.org'"), self::db()->fetchOne('SELECT id FROM customer_person')]);
        }
        $this->deleteAccount($both);
        self::assertSame($before ? 0 : 1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer'), 'After the move nothing links the two.');

        $this->rebuild();
        $import = $this->import($path);
        self::assertSame(0, (int) self::db()->fetchOne("SELECT COUNT(*) FROM app_user WHERE email = 'both@example.org'"), 'The staff account is erased again.');
        self::assertSame($customers, (int) self::db()->fetchOne('SELECT COUNT(*) FROM customer c JOIN customer_person p ON p.customer_id = c.id WHERE p.id = ?', [$second]));
        self::assertSame([1 - $customers, []], [$import->forgotten, $import->failedReplays]);
    }

    /** One damaged letter in the line of a staff account: neither the replay nor the import may read it as "customer too" (R-31-03). */
    public function testADamagedMarkerInTheErasureLogTouchesNeitherTheAccountNorTheCustomer(): void
    {
        $this->empty();
        $both = self::staff('both@example.org', profiles: [Profile::Editorial, Profile::Customer]);
        $second = RecordReferences::secondId($both);
        $path = (string) $this->export()->path;
        $this->rebuild();
        $this->import($path);
        $people = static fn (): array => [self::db()->fetchFirstColumn('SELECT id FROM app_user'), self::db()->fetchFirstColumn('SELECT p.id FROM customer_person p JOIN customer c ON c.id = p.customer_id')];
        self::assertSame([[$both], [$second]], $people());
        $ledger = self::getContainer()->get(FilesystemAccountErasureLedger::class);
        $ledger->record($both, new \DateTimeImmutable('2031-03-02 10:00:00'), staff: true);
        $log = $this->root . '/mail/account-erasures.jsonl';
        $whole = (string) file_get_contents($log);
        file_put_contents($log, str_replace('"staff"', '"staf"', $whole));

        try {
            self::getContainer()->get(ReplayAccountErasures::class)($log);
            self::fail('The replay took the log.');
        } catch (\RuntimeException $refused) {
            self::assertSame('Invalid newsletter erasure ledger entry.', $refused->getMessage());
        }
        self::assertSame([[$both], [$second]], $people(), 'The replay erased nobody.');

        $this->rebuild();
        $this->assertRefused('the erasure of persons whom the account log names', fn (): RecordReport => $this->import($path));
        self::assertSame([[], []], $people(), 'The import took everything back.');
        file_put_contents($log, $whole);
        $this->import($path);
        self::assertSame([[], [$second]], $people(), 'With the line repaired the staff account stays erased, and the customer is there.');
    }

    /** An old account whose address belongs to a customer already: its mails are that customer's, and go with them (#2511). */
    public function testTheMailsOfAnOldAccountGoToTheCustomerItBecame(): void
    {
        $this->empty();
        $mails = $customers = $persons = $accounts = [];

        foreach (['customer' => [Profile::Customer], 'staff' => [Profile::Editorial, Profile::Customer]] as $kind => $profiles) {
            $address = $kind . '@example.org';
            $accounts[$kind] = self::staff($address, profiles: $profiles);
            ['customer' => $customers[$kind], 'person' => $persons[$kind]] = self::customerSample($address);
            $mails[$kind] = (string) self::sample(self::db(), 'mail_intent', ['occasion' => 'account-email-changed', 'role' => 'customer', 'address' => $address, 'account_owner_id' => $accounts[$kind], 'recipient_name' => 'Zelda Quist', 'payload' => null, 'status' => 'accepted', 'snapshot_path' => null])['id'];
        }
        $path = (string) $this->export()->path;
        $this->rebuild();
        $this->import($path);
        $owners = self::db()->fetchAllKeyValue('SELECT id, account_owner_id FROM mail_intent');
        self::assertSame([$persons['customer'], $accounts['staff']], [$owners[$mails['customer']], $owners[$mails['staff']]], 'The mails of somebody who is staff stay with the staff account.');

        $people = self::getContainer()->get(ManagePeople::class);
        $people->trash('admin', $customers['customer'], $people->one($customers['customer'])->customer->revision);
        $people->delete('admin', $customers['customer'], $people->one($customers['customer'])->customer->revision);
        self::assertSame(['staff@example.org'], self::db()->fetchFirstColumn("SELECT address FROM mail_intent WHERE recipient_name IS NOT NULL OR address LIKE '%@%'"));
    }

    /**
     * An old customer account has the address of a person of a company (#2860). What happened to it concerns this person: the
     * company goes on, its colleague signs in, and the private addresses are shown to nobody.
     */
    #[TestWith(['active', null, null], 'an account in use')]
    #[TestWith(['deactivated', null, 'deactivated'], 'a blocked account')]
    #[TestWith(['trash', null, 'deactivated'], 'an account in the trash')]
    #[TestWith(['deactivated', 'active', 'active'], 'a blocked account beside one of the customer area')]
    public function testAnOldAccountOfAPersonOfACompanyChangesNothingForTheCompany(string $old, ?string $account, ?string $after): void
    {
        $this->empty();
        $user = self::staff('guest@example.org', $old, [Profile::Customer]);
        self::db()->insert('legacy_customer', ['user_id' => $user, 'revision' => 'r1']);
        $address = self::sample(self::db(), 'legacy_customer_address', ['user_id' => $user, 'postal' => '{"name":"Private Guest","street":"Private Street 1","city":"Dormagen"}'])['id'];
        self::db()->update('legacy_customer', ['default_id' => $address], ['user_id' => $user]);
        ['customer' => $company, 'person' => $guest] = self::customerSample('guest@example.org', person: ['first_name' => 'Greta', 'last_name' => 'Guest'], customer: ['kind' => 'company', 'company_name' => 'Example Ltd', 'revision' => 4]);
        $colleague = Uuid::v7()->toRfc4122();
        self::sample(self::db(), 'customer_person', ['id' => $colleague, 'customer_id' => $company, 'email' => 'colleague@example.org', 'locale' => 'en', 'profile_source' => 'customer', 'held_since' => null]);
        self::sample(self::db(), 'customer_account', ['person_id' => $colleague, 'status' => 'active', 'deactivated_from' => null]);

        if (null !== $account) {
            self::sample(self::db(), 'customer_account', ['person_id' => $guest, 'status' => $account, 'deactivated_from' => null]);
        }
        $path = (string) $this->export()->path;
        $this->rebuild();
        $notes = $this->import($path)->notes;

        self::assertSame([['active', 'company', 4, null, null]], self::db()->fetchAllNumeric('SELECT status, kind, revision, default_billing_address_id, default_shipping_address_id FROM customer'), 'The company is as it was, and the private address is no default.');
        self::assertSame([$guest => $after, $colleague => 'active'], self::db()->fetchAllKeyValue('SELECT p.id, a.status FROM customer_person p LEFT JOIN customer_account a ON a.person_id = p.id ORDER BY CASE WHEN p.id = ? THEN 0 ELSE 1 END', [$guest]));
        self::assertSame([[$address, $company, 'staff', null]], self::db()->fetchAllNumeric('SELECT id, customer_id, source, shared_at FROM customer_address'), 'Staff have it, and nobody of the company sees it.');

        if (null === $account && null !== $after) {
            self::assertSame(['invited', null], self::db()->fetchNumeric('SELECT deactivated_from, password_hash FROM customer_account WHERE person_id = ?', [$guest]), 'Reactivated, they still need an invitation.');
        }
        $named = array_map(static fn (array $note): array => $note['items'], array_intersect_key($notes, array_flip([CarriedCustomers::BLOCKED, CarriedCustomers::LOCKED, CarriedCustomers::KEPT, CarriedCustomers::PRIVATE_ADDRESSES])));
        self::assertEquals(match (true) {
            null !== $account => [CarriedCustomers::KEPT => [$company], CarriedCustomers::PRIVATE_ADDRESSES => [$company]],
            null !== $after   => [CarriedCustomers::LOCKED => [$company], CarriedCustomers::PRIVATE_ADDRESSES => [$company]],
            default           => [CarriedCustomers::PRIVATE_ADDRESSES => [$company]],
        }, $named);
    }

    /** @return iterable<string, array{string, string}> what is wrong on the old site, `:own` and `:other` two customers, and the rule in the refusal */
    public static function contradictions(): iterable
    {
        yield 'a missing reservation' => ["DELETE FROM customer_number WHERE origin = 'record' AND owner_id = :own", 'A customer has a number'];

        yield 'a foreign reservation' => ["UPDATE customer_number SET owner_id = '01940000-0000-7000-8000-000000000001' WHERE origin = 'record' AND owner_id = :other", 'A live number belongs to an existing customer'];

        yield 'a private customer with two persons' => ["UPDATE customer SET kind = 'person', company_name = NULL WHERE id = :own", 'A private customer has exactly one person'];

        yield 'a private customer without a person' => ['DELETE FROM customer_person WHERE customer_id = :other', 'A private customer has exactly one person'];

        yield 'nobody is the main person' => ['UPDATE customer SET main_person_id = NULL WHERE id = :own', 'only a company without a person has none'];

        yield 'the main person of somebody else' => ['UPDATE customer SET main_person_id = (SELECT p.id FROM customer_person p WHERE p.customer_id = :other) WHERE id = :own', 'The main person belongs to the customer'];

        yield 'a contact detail of a person of somebody else' => ['UPDATE customer_contact SET person_id = (SELECT p.id FROM customer_person p WHERE p.customer_id = :other) WHERE customer_id = :own', 'names a person only of that one'];

        yield 'a default address of somebody else' => ['UPDATE customer SET default_billing_address_id = (SELECT a.id FROM customer_address a WHERE a.customer_id = :other) WHERE id = :own', 'in the address book of the customer'];
    }

    /** Every column of such a file is fine and every row arrives; only the finished model shows it (#2860). A dry run says the same. */
    #[DataProvider('contradictions')]
    public function testAFileWhoseCustomersDoNotFitTogetherIsRefused(string $wrong, string $rule): void
    {
        $this->empty();
        ['customer' => $own, 'person' => $person] = self::customerSample('own@example.org', customer: ['kind' => 'company', 'company_name' => 'Example Ltd']);
        self::sample(self::db(), 'customer_person', ['customer_id' => $own, 'email' => 'colleague@example.org', 'locale' => 'en', 'profile_source' => 'staff', 'held_since' => null]);
        self::sample(self::db(), 'customer_contact', ['customer_id' => $own, 'person_id' => $person, 'kind' => 'phone']);
        $other = self::customerSample('other@example.org')['customer'];
        self::sample(self::db(), 'customer_address', ['customer_id' => $other, 'source' => 'staff']);
        $sound = (string) $this->export()->path;
        self::db()->executeStatement($wrong, array_filter(['own' => $own, 'other' => $other], static fn (string $name): bool => str_contains($wrong, ':' . $name), \ARRAY_FILTER_USE_KEY));
        $path = (string) $this->export()->path;

        foreach ([true, false] as $dryRun) {
            $this->rebuild();
            $this->assertRefused($rule, fn (): RecordReport => $this->import($path, $dryRun));
            self::assertSame([0, 0, 0], array_map(static fn (string $table): int => (int) self::db()->fetchOne('SELECT COUNT(*) FROM ' . $table), ['customer', 'customer_person', 'customer_number']), 'Nothing of it stays.');
        }
        self::assertSame(2, $this->import($sound)->tables['customer']['written'], 'The same records without the mistake arrive.');
    }

    /** Plan 31, R-31-52 is about the accounts of today. Who has an account of the customer area keeps it, with the password (#2511). */
    public function testAnAccountOfTheCustomerAreaArrivesAsItIsAndSignInsStayBehind(): void
    {
        $this->empty();
        $accounts = [];

        foreach (['active' => 'active', 'deactivated' => 'active', 'invited' => 'active', 'invited-trash' => 'trash'] as $name => $status) {
            $person = self::customerSample($name . '@example.org', $status)['person'];
            $state = strstr($name . '-', '-', true);
            $accounts[$name] = (string) self::sample(self::db(), 'customer_account', ['person_id' => $person, 'status' => $state, 'deactivated_from' => 'deactivated' === $state ? 'active' : null] + ('invited' === $state ? ['password_hash' => null, 'confirmed_at' => null] : []))['id'];
        }
        $rows = fn (string $sql): array => self::db()->fetchAllAssociative($sql);
        $held = 'SELECT * FROM customer_account ORDER BY id';
        $before = $rows($held);
        // A neutral notice names no account; only this private record finds it when the customer is erased later.
        $notice = self::sample(self::db(), 'mail_intent', ['occasion' => 'account-exists', 'account_owner_id' => null, 'status' => 'accepted', 'snapshot_path' => null]);
        self::sample(self::db(), 'reset_mail_record', ['id' => $notice['record_id'], 'user_id' => $accounts['active'], 'entry' => 'account']);

        foreach (['invitation' => ['purpose' => 'email-change'], 'password_reset_request' => [], 'remember_device' => []] as $table => $values) {
            self::sample(self::db(), $table, ['user_id' => $accounts['active'], 'entry' => 'account'] + $values);
        }
        $report = $this->export();
        self::assertSame('Invited customers whose link stops working: 1. Send the invitations again.', $report->hints[0] ?? null, 'Nobody here needs a new password, and nobody invites a person in the trash.');
        self::assertCount(2, $report->hints);
        self::assertNotContains('reset_mail_record', array_column($report->left, 'table'));
        self::assertContains(['table' => 'invitation', 'count' => 1, 'reason' => 'open links live for two days; invite again'], $report->left);

        foreach (['password_reset_request', 'remember_device'] as $table) {
            self::db()->executeStatement('DELETE FROM ' . $table);
        }
        $this->rebuild();
        self::assertSame(1, $this->import((string) $report->path)->notes[CarriedCustomers::INVITED]['count'] ?? null, 'The import counts the same.');
        self::assertSame($before, $rows($held), 'State, password hash and times as they were.');
        self::assertSame([['id' => $notice['record_id'], 'user_id' => $accounts['active'], 'entry' => 'account']], $rows('SELECT id, user_id, entry FROM reset_mail_record'));
        self::assertSame([[], [], []], [$rows('SELECT id FROM invitation'), $rows('SELECT id FROM password_reset_request'), $rows('SELECT id FROM remember_device')]);
    }

    public function testObstaclesStopAnExportAndAcceptedMailNeverLeaves(): void
    {
        $this->empty();
        $waiting = self::sample(self::db(), 'mail_intent', ['status' => 'queued', 'snapshot_path' => null]);
        $copy = self::sample(self::db(), 'mail_archive', ['status' => 'pending']);
        $this->assertRefused('--accept=waiting-mail', fn (): RecordReport => $this->export());
        self::assertSame([], glob($this->root . '/carry-over/*'), 'a refused export leaves no file');
        $path = (string) $this->export(['waiting-mail'])->path;
        $ledger = self::getContainer()->get(FilesystemContactDeletionLedger::class);
        $ledger->beginDeletion(Uuid::v7()->toRfc4122(), new \DateTimeImmutable('2031-03-01 10:00:00'));
        $this->assertRefused('app:contact:reconcile-deletions', fn (): RecordReport => $this->export(['waiting-mail', 'contact-deletions']));

        $ledger->markAborted((string) array_key_first($ledger->pendingFrom($ledger->livePath())));
        self::sample(self::db(), 'messenger_messages', ['queue_name' => 'default', 'body' => 'O:EraseModuleBatch']);
        $this->assertRefused('still being deleted', fn (): RecordReport => $this->export(['waiting-mail', 'module-erasure', 'queue']));
        self::db()->update('messenger_messages', ['queue_name' => 'failed'], ['queue_name' => 'default']);
        self::assertContains(['table' => 'messenger_messages', 'count' => 1, 'reason' => 'failed jobs; look at them with messenger:failed:show'], $this->export(['waiting-mail'])->left);

        $this->rebuild();
        $this->import($path);
        self::assertSame(['status' => 'cancelled', 'payload' => null], self::db()->fetchAssociative('SELECT status, payload FROM mail_intent WHERE id = ?', [$waiting['id']]));
        self::assertSame('skipped', self::db()->fetchOne('SELECT status FROM mail_archive WHERE id = ?', [$copy['id']]));
    }

    public function testStarterContentWithoutActivityLeavesRoomForOneImport(): void
    {
        $this->assertFixtureMedia();
        $this->empty();
        self::sample(self::db(), 'contact_request', ['name' => 'Original enquiry']);
        $path = (string) $this->export()->path;
        $this->empty();

        self::assertFileExists(__DIR__ . '/../../../../fixtures/demo/web-agency/activity.json');
        self::getContainer()->set(DemoBackup::class, new RecordingDemoBackup());
        $application = new Application(self::$kernel ?? throw new \LogicException('No kernel.'));
        $seed = new CommandTester($application->find('app:seed'));
        self::assertSame(0, $seed->execute([]), $seed->getDisplay());
        $fixtures = new CommandTester($application->find('app:fixtures'));

        self::assertSame(0, $fixtures->execute(['set' => 'web-agency', '--force' => true, '--no-activity' => true]), $fixtures->getDisplay());
        self::assertGreaterThan(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM media_asset'));
        self::assertSame(['newsletter'], self::db()->fetchFirstColumn('SELECT list_key FROM newsletter_list'));

        $this->import($path);
        $this->assertRefused('already holds records', fn (): RecordReport => $this->import($path));
        self::assertSame(['Original enquiry'], self::db()->fetchFirstColumn('SELECT name FROM contact_request'));
    }

    public function testImportComposesTheDeveloperCompanyAndPreservesTheStreet(): void
    {
        $this->empty();
        self::sample(self::db(), 'operators', ['id' => 1, 'developer_company' => "Cafe\u{0301}", 'developer_street' => "Alle\u{0301}e"]);
        $path = (string) $this->export()->path;

        $this->rebuild();
        $this->import($path);

        self::assertSame(['Café', "Alle\u{0301}e"], self::db()->fetchNumeric('SELECT developer_company, developer_street FROM operators WHERE id = 1'));
    }

    public function testAnExpandingStaffNameRefusesTheWholeImport(): void
    {
        $this->empty();
        self::staff('anna@example.org', profiles: [Profile::Contact]);
        $id = self::staff('zoe@example.org', profiles: [Profile::Contact]);
        self::db()->update('app_user', ['display_name' => str_repeat('q', 99) . "\u{0344}"], ['id' => $id]);
        $path = (string) $this->export()->path;

        $this->rebuild();
        $this->assertRefused('app_user.display_name exceeds 100 characters', fn (): RecordReport => $this->import($path));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM app_user'));
    }

    public function testAFilledTargetAndADamagedFileChangeNothing(): void
    {
        $this->empty();
        $id = Uuid::v7()->toRfc4122();
        self::sample(self::db(), 'contact_request');
        self::sample(self::db(), 'contact_attachment', ['id' => $id]);
        new Filesystem()->dumpFile($this->root . '/attachments/' . $id, 'content');
        $path = (string) $this->export()->path;
        $this->assertRefused('already holds records: contact_request', fn (): RecordReport => $this->import($path));

        $this->rebuild();
        $bytes = (string) file_get_contents($path);
        file_put_contents($path, substr($bytes, 0, -30));
        $this->assertRefused('damaged or incomplete', fn (): RecordReport => $this->import($path));
        self::assertSame(0, (int) self::db()->fetchOne('SELECT COUNT(*) FROM contact_request'), 'rows before the damage are rolled back');
        self::assertSame([], glob($this->root . '/attachments/*'), 'and files are removed');

        file_put_contents($path, $bytes);
        $this->import($path);
        self::assertSame(1, (int) self::db()->fetchOne('SELECT COUNT(*) FROM contact_request'), 'the whole file still works');
    }

    public function testBothCommandsReportCountsWithoutAnyPersonalValue(): void
    {
        $this->empty();
        self::sample(self::db(), 'contact_request', ['name' => 'Canary Name', 'email' => 'canary@example.org', 'message' => 'canary text']);
        self::staff('canary-customer@example.org', profiles: [Profile::Customer]);
        $application = new Application(self::$kernel ?? throw new \LogicException('No kernel.'));
        $export = new CommandTester($application->find('app:records:export'));
        self::assertSame(0, $export->execute(['--dry-run' => true]));
        self::assertStringContainsString('nothing was written', $export->getDisplay());
        self::assertDirectoryDoesNotExist($this->root . '/carry-over');
        self::assertSame(0, $export->execute([]));
        self::assertMatchesRegularExpression('/Enquiries\s+contact_request\s+1\b/', $export->getDisplay());
        self::assertMatchesRegularExpression('/^\S+\/carry-over\/records-\S+\.bxr$/m', $export->getDisplay(), 'the path stands on one line and can be copied');
        self::assertStringContainsString('After the import: Customers who need a new password: 1. Customer registration of this site: Invitation only.', $export->getDisplay());
        $written = glob($this->root . '/carry-over/*.bxr');
        self::assertIsArray($written);
        self::assertCount(1, $written);
        $path = $written[0];

        $this->rebuild();
        $import = new CommandTester($application->find('app:records:import'));
        self::assertSame(1, $import->execute(['file' => $this->root . '/none.bxr']));
        self::assertSame(0, $import->execute(['file' => $path, '--dry-run' => true]));
        self::assertFileExists($path);
        self::assertSame(0, $import->execute(['file' => $path, '--delete-file' => true]));
        self::assertMatchesRegularExpression('/Enquiries\s+contact_request\s+1\s+1\b/', $import->getDisplay());
        self::assertStringContainsString('Record file of release 3.9.0, written 20', $import->getDisplay());
        self::assertFileDoesNotExist($path);
        self::assertStringNotContainsStringIgnoringCase('canary', $export->getDisplay() . $import->getDisplay());
    }

    /**
     * Whoever adds a table or a column decides here whether it survives a rebuild.
     *
     * A new column of a carried table goes into its declaration twice: into the list of columns, and into `since` with the value that
     * the rows of an older file get. Files written by an earlier release do not have it, and without `since` every one of them would
     * be refused, in the maintenance window of a live site. testAFileOfTheFirstFormatStillImports shows that. A column or a table that the
     * database drops stays in the declaration; `source` and `adapt` translate it.
     */
    public function testEveryTableAndEveryColumnIsClassified(): void
    {
        $tables = $this->tables();
        $left = self::getContainer()->get(LeftBehind::class);
        $known = [...array_keys($tables), ...array_keys(LeftBehind::TRANSLATED), ...array_keys(LeftBehind::NAMED), ...LeftBehind::SILENT];
        self::assertSame([], array_values(array_diff($left->tables(), $known)), 'Declare the table as CarriedRecords or name it in LeftBehind.');
        $listed = [...array_keys(LeftBehind::TRANSLATED), ...array_keys(LeftBehind::NAMED), ...LeftBehind::SILENT];
        self::assertSame([], array_values(array_diff($listed, $left->tables())), 'LeftBehind names a table that does not exist. Whoever creates it has to decide again.');
        // A table with rows that nobody declared, as a build-out may have it, is named with its rows.
        $this->empty();
        self::sample(self::db(), 'contact_deletion');
        self::assertSame(['contact_deletion' => 1], $left->undeclared(array_values(array_diff(array_keys($tables), ['contact_deletion']))));

        foreach ($tables as $name => $table) {
            if (!$table->helper) {
                $columns = array_keys(self::columnsOf(self::db(), $name));
                self::assertSame([], array_values(array_diff($columns, array_keys($table->columns), array_keys($table->leaves), LeftBehind::TRANSLATED[$name] ?? [])), $name . ': declare the column (with a value in since) or say why it stays behind.');
                self::assertSame([], array_values(array_diff(array_keys($table->columns), $columns)), $name . ': the declared column is gone. Translate it in adapt.');
            }
        }
    }

    /** The deletion as the administration does it, with its line in the log. */
    private function deleteAccount(string $id): void
    {
        $admin = self::staff('admin-' . bin2hex(random_bytes(4)) . '@example.org');
        $access = self::getContainer()->get(StaffAccess::class);
        $access->trash($admin, $id);
        $access->delete($admin, $id);
    }
}
