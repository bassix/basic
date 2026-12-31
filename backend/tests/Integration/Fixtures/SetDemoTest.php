<?php

declare(strict_types=1);

namespace App\Tests\Integration\Fixtures;

use App\Core\Blog\Application\BlogRepository;
use App\Core\Blog\Application\ReadBlog;
use App\Core\Blog\Application\ReadTaxonomy;
use App\Core\Blog\Application\TaxonomyRepository;
use App\Core\Blog\Application\TaxonomySlugs;
use App\Core\Blog\Application\WriteBlog;
use App\Core\Blog\Domain\BlogContent;
use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\PostTranslation;
use App\Core\Blog\Domain\TaxonomyType;
use App\Core\Blog\Domain\Term;
use App\Core\Blog\Domain\TermTranslation;
use App\Core\Contact\Domain\ContactActivity;
use App\Core\Contact\Domain\ContactReply;
use App\Core\Contact\Domain\ContactRequest;
use App\Core\Contact\Domain\ContactRequestStatus;
use App\Core\Content\Application\Blocks\BlockCatalog;
use App\Core\Content\Application\Blocks\BlockStore;
use App\Core\Content\Application\Blocks\BlockValidator;
use App\Core\Content\Domain\Block;
use App\Core\Fixtures\DemoActivity;
use App\Core\Fixtures\DemoMedia;
use App\Core\Fixtures\DemoSet;
use App\Core\Fixtures\DemoSetOperator;
use App\Core\Fixtures\DemoSetReport;
use App\Core\Fixtures\SetDemo;
use App\Core\Identity\Application\RequestPasswordReset;
use App\Core\Identity\Application\StaffInvitations;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Mail\Application\MailAccounts;
use App\Core\Mail\Application\MailHistory;
use App\Core\Mail\Application\MailPreviews;
use App\Core\Mail\Domain\MailAccount;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Media\Application\MediaFolders;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Media\Domain\MediaFolder;
use App\Core\Media\Infrastructure\ReleaseName;
use App\Core\Newsletter\Application\CampaignAudience;
use App\Core\Newsletter\Application\CampaignTarget;
use App\Core\Newsletter\Application\CampaignViews;
use App\Core\Newsletter\Application\NewsletterLists;
use App\Core\Newsletter\Application\PlanCampaignSending;
use App\Core\Newsletter\Domain\Campaign;
use App\Core\Newsletter\Domain\ListMembership;
use App\Core\Newsletter\Domain\NewsletterList;
use App\Core\Newsletter\Domain\Segment;
use App\Core\Newsletter\Domain\Subscriber;
use App\Core\Newsletter\Infrastructure\ContentSet\SetActivity;
use App\Core\Newsletter\Infrastructure\Persistence\DefaultNewsletterListSeeder;
use App\Core\Newsletter\Presentation\Api\NewsletterPreferencesController;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Domain\EmailAddress;
use App\Core\Shared\Domain\FixtureLoad;
use App\Core\Site\Application\AdministerOperator;
use App\Core\Site\Application\GetSite;
use App\Core\Site\Application\NavigationStore;
use App\Core\Site\Application\PageContentLifecycle;
use App\Core\Site\Application\PageRoutes;
use App\Core\Site\Application\PageStore;
use App\Core\Site\Application\ReadPages;
use App\Core\Site\Application\ReservedPaths;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Domain\ManagedPage;
use App\Core\Site\Domain\NavigationEntry;
use App\Core\Site\Infrastructure\Persistence\NavigationSeeder;
use App\Core\Site\Infrastructure\Persistence\OperatorSeeder;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\SetCustomersContract;
use App\Tests\Support\SetOperatorFixture;
use App\Tests\Support\TableSnapshot;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Messenger\Bridge\Doctrine\Transport\DoctrineTransport;
use Symfony\Component\Uid\Uuid;

/** The data-set loader (#941) with a small generated set: structure, images through the pipeline, reload and overwrite. */
final class SetDemoTest extends KernelTestCase
{
    use \Symfony\Bundle\FrameworkBundle\Test\MailerAssertionsTrait;
    use SetCustomersContract;

    private string $directory = '';

    private string $projectDirectory = '';

    protected function setUp(): void
    {
        self::bootKernel();
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $this->directory = __DIR__ . '/../../../var/basic-set-demo-' . bin2hex(random_bytes(6));
        $this->projectDirectory = $this->directory . '-project';
        $this->writeSet();
    }

    protected function tearDown(): void
    {
        $entities = $this->entities();
        $storage = self::getContainer()->getParameter('app.media_dir');

        foreach ($entities->getRepository(MediaAsset::class)->findAll() as $asset) {
            new Filesystem()->remove([$storage . '/private/' . $asset->id, $storage . '/public/' . $asset->id]);
        }
        new Filesystem()->remove([$this->directory, $this->projectDirectory]);
        parent::tearDown();
    }

    public function testMalformedFilesCannotReplaceRowsOrReceipts(): void
    {
        $this->newsletterSet('activity');
        $this->writeBlocks('about', [['type' => 'x-demo', 'translations' => ['en' => ['heading' => 'Welcome', 'cards' => [['title' => 'One']]]]]]);
        $demo = $this->demo();
        self::assertSame('loaded', $demo->load('mini', false));
        $db = $this->entities()->getConnection();
        $before = TableSnapshot::database($db);
        self::assertNotEmpty(TableSnapshot::table($db, 'fixture_load'));
        self::assertNotEmpty(TableSnapshot::table($db, 'newsletter_subscriber'));
        self::assertNotEmpty(TableSnapshot::table($db, 'newsletter_campaign'));

        $manifest = (string) file_get_contents($this->directory . '/mini/set.json');
        $cases = [
            ['set.json', str_replace('"footer":', '"footers":', $manifest), 'set.json.footers'],
            ['set.json', str_replace('"id":"about-footer"', '"id":"about-footer","visible":null', $manifest), 'set.json.footer[1].visible'],
            ['set.json', '{"footer":[{"children":[{"visible":"false"}]}]}', 'set.json.footer[0].children[0].visible'],
            ['set.json', '{"header":[{"excerpt":null}]}', 'header[0].excerpt'],
            ['set.json', '{"header":[{"eyebrow":[]}]}', 'header[0].eyebrow'],
            ['set.json', '{"header":[{"seoTitle":{"en":false}}]}', 'header[0].seoTitle'],
            ['set.json', '{"header":[{"metaDescription":1}]}', 'header[0].metaDescription'],
            ['content/about.blocks.json', '[{"id":null,"type":"text","translations":{"en":{"body":"Hello"}}}]', 'about.blocks.json[0].id'],
            ['content/about.blocks.json', '[{"version":null,"type":"text","translations":{"en":{"body":"Hello"}}}]', 'about.blocks.json[0].version'],
            ['content/about.blocks.json', '[{"visibleFrom":false}]', 'about.blocks.json[0].visibleFrom'],
            ['content/about.blocks.json', '[{"visibleUntilDays":"2"}]', 'about.blocks.json[0].visibleUntilDays'],
            ['set.json', '{"header":[{"childern":[]}]}', 'header[0].childern'],
            ['set.json', '{"gallery":[{"foldr":"photos"}]}', 'gallery[0].foldr'],
            ['set.json', '{"archives":[{"filename":"guide"}]}', 'archives[0].filename'],
            ['media/about.jpg.json', '{"model":"demo","metadata":{"altt":{}}}', 'about.jpg.json.metadata.altt'],
            ['content/about.de.md', "---\n{\"seoTtle\":\"About\"}\n---\nBody", 'about.de.md.seoTtle'],
            ['activity.json', '{"contacts":[{"repy":{}}]}', 'contacts[0].repy'],
            ['activity.json', '{"contacts":[{"reply":{"stats":"sent"}}]}', 'contacts[0].reply.stats'],
            ['activity.json', '{"mails":[{"emali":"demo@example.org"}]}', 'mails[0].emali'],
            ['activity.json', '{"subscribers":[{"lits":[]}]}', 'subscribers[0].lits'],
            ['campaigns.json', '[{"deliverys":[]}]', 'campaigns.json[0].deliverys'],
            ['campaigns.json', '[{"content":{"en":{"preheder":"News"}}}]', 'campaigns.json[0].content.en.preheder'],
            ['activity.json', '{"subcribers":[]}', 'unknown section'],
            ['activity.json', '[]', 'activity.json'],
            ['activity.json', '{"contacts":null}', 'contacts'],
            ['activity.json', '{"mails":{}}', 'mails'],
            ['activity.json', '{"lists":{"0":{}}}', 'lists'],
            ['activity.json', '{"subscribers":null}', 'subscribers'],
            ['activity.json', '{"segments":[[]]}', 'segments[0]'],
            ['activity.json', '{"contacts":[{"assign":null}]}', 'assign'],
            ['activity.json', '{"contacts":[{"reply":[]}]}', 'reply'],
            ['activity.json', '{"subscribers":[{"lists":{}}]}', 'lists'],
            ['campaigns.json', '{}', 'campaigns.json'],
            ['campaigns.json', '[{"deliveries":null}]', 'deliveries'],
            ['campaigns.json', '[{"content":{"en":{"preheader":null}}}]', 'preheader'],
            ['lists.json', '{"lists":{}}', 'lists'],
            ['set.json', '{"name":"mini","receipt":"demo-mini-v1","contents":null}', 'contents'],
            ['set.json', '{"header":[{"children":{}}]}', 'children'],
            ['set.json', '{"terms":[]}', 'terms'],
            ['set.json', '{"terms":{"tags":null}}', 'tags'],
            ['set.json', '{"operator":{"representatives":{}}}', 'representatives'],
            ['set.json', '{"operator":{"moderationRecipients":null}}', 'moderationRecipients'],
            ['content/about.blocks.json', '{}', 'about.blocks.json'],
            ['content/about.blocks.json', '[{"type":"x-demo","translations":{"en":{"heading":"Welcome","cards":{}}}}]', 'translations.en.cards'],
            ['content/about.blocks.json', '[{"type":"x-demo","translations":{"en":{"heading":"Welcome","cards":null}}}]', 'translations.en.cards'],
            ['content/about.blocks.json', '[{"type":"x-demo","translations":{"en":{"cards":[[]]}}}]', 'translations.en.cards[0]'],
            ['content/about.blocks.json', '[{"type":"x-demo","shared":{"categories":""}}]', 'shared.categories'],
            ['content/about.blocks.json', '[{"type":"x-demo","translations":{"en":{"cards":[{"title":[]}]}}}]', 'cards[0].title'],
            ['content/about.de.md', "---\n{\"seoTitle\":false}\n---\nBody", 'seoTitle'],
            ['media/about.jpg.json', '{"metadata":{"alt":null}}', 'alt'],
            ['activity.json', '{', 'activity.json'],
        ];

        foreach ($cases as [$name, $raw, $field]) {
            $file = $this->directory . '/mini/' . $name;
            $original = is_file($file) ? file_get_contents($file) : null;
            file_put_contents($file, $raw);

            try {
                $demo->load('mini', true);
                self::fail('Accepted malformed ' . $name . ' at ' . $field);
            } catch (\InvalidArgumentException $error) {
                self::assertStringContainsString($field, $error->getMessage());
            } finally {
                if (null === $original) {
                    unlink($file);
                } else {
                    file_put_contents($file, $original);
                }
            }
            self::assertSame($before, TableSnapshot::database($db), $field);
        }
    }

    public function testOversizedMarkdownWithoutBlocksCannotReplaceRowsOrReceipt(): void
    {
        $demo = $this->demo();
        self::assertSame('loaded', $demo->load('mini', false));
        $db = $this->entities()->getConnection();
        self::assertNotNull($this->entities()->find(FixtureLoad::class, 'demo-mini-v1'));
        $before = TableSnapshot::database($db);
        file_put_contents($this->directory . '/mini/content/about.en.md', str_repeat('x', 262145), \FILE_APPEND);

        try {
            $demo->load('mini', true);
            self::fail('Oversized Markdown must stop the overwrite.');
        } catch (\RuntimeException $error) {
            self::assertStringContainsString('Invalid Markdown body.', $error->getMessage());
        }
        self::assertSame($before, TableSnapshot::database($db));
    }

    public function testBareDocumentAddressesCannotOverflowMarkdownAfterReceiptRemoval(): void
    {
        $demo = $this->demo();
        self::assertSame('loaded', $demo->load('mini', false));
        $db = $this->entities()->getConnection();
        self::assertNotNull($this->entities()->find(FixtureLoad::class, 'demo-mini-v1'));
        $before = TableSnapshot::database($db);

        $set = $this->directory . '/mini';
        new Filesystem()->mkdir($set . '/examples/example');
        file_put_contents($set . '/examples/example/readme.md', 'Example');
        $manifest = json_decode((string) file_get_contents($set . '/set.json'), true, 32, \JSON_THROW_ON_ERROR);
        $manifest['archives'] = [['id' => 'example', 'titles' => array_fill_keys(BlogContent::LOCALES, 'Example'), 'fileName' => str_repeat('a', 80)]];
        file_put_contents($set . '/set.json', json_encode($manifest, \JSON_THROW_ON_ERROR));
        // Each released address takes 196 bytes. With spaces these alone exceed 262144 bytes.
        file_put_contents($set . '/content/about.en.md', str_repeat(' {{document:example}}', 1331), \FILE_APPEND);

        try {
            $demo->load('mini', true);
            self::fail('Expanded document addresses must stop the overwrite.');
        } catch (\RuntimeException $error) {
            self::assertStringContainsString('Invalid Markdown body.', $error->getMessage());
        }
        self::assertSame($before, TableSnapshot::database($db));
    }

    public function testLoadBuildsStructureContentAndReleasedImagesAndReloadChangesNothing(): void
    {
        $demo = $this->demo();
        self::assertTrue($demo->known('mini'));
        self::assertFalse($demo->known('missing'));
        self::assertSame('loaded', $demo->load('mini', false));

        $asset = $this->entities()->getRepository(MediaAsset::class)->findOneBy(['key' => 'demo-mini-about']);
        self::assertInstanceOf(MediaAsset::class, $asset);
        self::assertSame('ready', $asset->status);
        self::assertNotSame([], $asset->variants);
        self::assertNotNull($asset->releasedProfile, 'A demo image is released, so it is public.');
        self::assertEqualsCanonicalizing(['de' => 'Ein helles Büro', 'en' => 'A bright office'], $asset->alt);

        $pages = self::getContainer()->get(ReadPages::class);
        $about = $pages->resolve('de', 'ueber-uns/ueber-das-studio');
        self::assertSame('Über das Studio', $about['content']['title']);
        self::assertSame($asset->id, $about['content']['teaserMediaId'], 'The image is the Page teaser and appears once; the body carries no second copy.');
        self::assertStringNotContainsString($asset->id, $about['content']['bodyHtml']);
        self::assertSame('About the studio', $pages->resolve('en', 'about-us/about-the-studio')['content']['title']);
        $listing = $pages->resolve('de', 'neuigkeiten');
        self::assertSame(1, $listing['total']);
        self::assertSame('Erste Meldung', $listing['items'][0]['title']);
        self::assertSame('Erste Meldung', $pages->resolve('de', 'neuigkeiten/erste-meldung')['content']['title']);
        self::assertContains('Über uns', array_column($this->headerLabels(), 'de'));
        self::assertContains('Neuigkeiten', array_column($this->headerLabels(), 'de'));
        self::assertContains('Impressum', array_column($this->footerLabels(), 'de'));
        $aboutPage = array_find($this->pages()->all(), static fn ($page): bool => 'page' === $page->kind && 'ueber-das-studio' === ($page->slugs['de']['slug'] ?? null));
        self::assertNotNull($aboutPage);
        $appearances = array_filter([...$this->entries()->entries(), ...$this->entries()->entries('nav:footer')], static fn (NavigationEntry $entry): bool => 'managed' === $entry->targetType && $entry->targetValue === $aboutPage->id);
        self::assertCount(2, $appearances, 'One content in two places: one Page, two appearances.');
        self::assertInstanceOf(Post::class, $this->blog()->post(Uuid::v5(Uuid::fromString('b3a6f0de-5c1e-5a3f-9d3b-6c1f2a0e7d41'), 'mini:content:draft')->toRfc4122()));

        $counts = $this->counts();
        self::assertSame('unchanged', $demo->load('mini', false));
        self::assertSame($counts, $this->counts());
    }

    public function testActivityFixturesAreCompleteInertAndReplaceOnlyTheirOwnRecords(): void
    {
        $source = self::getContainer()->getParameter('kernel.project_dir') . '/../fixtures/demo/web-agency/';
        copy($source . 'campaigns.json', $this->directory . '/mini/campaigns.json');
        copy($source . 'activity.json', $this->directory . '/mini/activity.json');
        $demo = $this->demo();
        self::assertSame('loaded', $demo->load('mini', false));
        $set = DemoSet::read($this->directory, 'mini');
        $em = $this->entities();
        $db = $em->getConnection();
        self::assertSame('Olin Fablebrook', $db->fetchOne('SELECT name FROM contact_request WHERE id = ?', [$set->uuid('contact', 'needs-reply')]));
        self::assertSame('Luca Esempiovalle', $db->fetchOne('SELECT name FROM contact_request WHERE id = ?', [$set->uuid('contact', 'new-it')]));
        self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM app_user'), 'Loading does not create staff accounts.');
        self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM contact_activity'), 'Assignment is skipped without eligible staff.');
        self::assertSame(['done' => 1, 'new' => 2, 'read' => 3, 'spam' => 1], array_map(intval(...), $db->fetchAllKeyValue('SELECT status, COUNT(*) FROM contact_request GROUP BY status ORDER BY status')));
        self::assertSame(
            [
                'accepted' => 35,
                'failed'   => 4,
            ],
            array_map(
                intval(...),
                $db->fetchAllKeyValue('SELECT status, COUNT(*) FROM mail_intent GROUP BY status ORDER BY status')
            )
        );
        self::assertEqualsCanonicalizing(MailPreviews::TEMPLATES, $db->fetchFirstColumn('SELECT DISTINCT occasion FROM mail_intent'));
        self::assertSame('operator', $db->fetchOne('SELECT role FROM mail_intent WHERE occasion = ?', ['comment-notification']));

        foreach ([RequestPasswordReset::MAIL, StaffInvitations::MAIL] as $occasion) {
            self::assertSame(['accepted', 'failed'], $db->fetchFirstColumn('SELECT status FROM mail_intent WHERE occasion = ? ORDER BY status', [$occasion]));

            foreach ($db->fetchFirstColumn('SELECT address FROM mail_intent WHERE occasion = ?', [$occasion]) as $address) {
                self::assertStringEndsWith('@example.invalid', $address);
            }
        }
        self::assertEqualsCanonicalizing(BlogContent::LOCALES, array_column($set->activity['contacts'], 'locale'));
        self::assertSame(['blocked' => 4, 'bounced' => 1, 'confirmed' => 1, 'pending' => 1, 'unsubscribed' => 1], array_map(intval(...), $db->fetchAllKeyValue('SELECT status, COUNT(*) FROM newsletter_subscriber GROUP BY status ORDER BY status')));
        self::assertSame(2, (int) $db->fetchOne('SELECT COUNT(*) FROM newsletter_list'));
        self::assertSame(2, (int) $db->fetchOne('SELECT COUNT(*) FROM newsletter_segment'));
        self::assertSame(6, (int) $db->fetchOne('SELECT COUNT(*) FROM newsletter_list_member'));
        self::assertSame(8, (int) $db->fetchOne('SELECT COUNT(*) FROM newsletter_consent'));
        self::assertSame(2, (int) $db->fetchOne('SELECT COUNT(*) FROM contact_reply WHERE quoted = :quoted', ['quoted' => true], ['quoted' => \Doctrine\DBAL\Types\Types::BOOLEAN]));
        $reply = $em->find(ContactReply::class, $set->uuid('contact-reply', 'reply-failed'));
        self::assertInstanceOf(ContactReply::class, $reply);
        self::assertSame(1, $reply->orderKey);
        self::assertStringContainsString("\n> ", $reply->message);
        self::assertSame('failed', self::getContainer()->get(MailHistory::class)->deliveryOf('contact-reply', $reply->id));

        $views = self::getContainer()->get(CampaignViews::class);

        foreach (['draft', 'scheduled', 'sent', 'partial'] as $key) {
            $row = $views->detailOf($set->uuid('campaign', $key));
            self::assertNotNull($row);
            self::assertEqualsCanonicalizing(BlogContent::LOCALES, array_keys($row['content']));
        }
        $partial = $views->detailOf($set->uuid('campaign', 'partial'));
        self::assertNotNull($partial);
        self::assertSame('sent', $partial['status']);
        self::assertSame(3, $partial['expectedRecipients']);
        self::assertSame(3, $partial['counters']['selected']);
        self::assertSame(2, $partial['counters']['accepted']);
        self::assertSame(1, $partial['counters']['failed']);
        $scheduled = $views->detailOf($set->uuid('campaign', 'scheduled'));
        self::assertNotNull($scheduled);
        self::assertGreaterThan(self::getContainer()->get(Clock::class)->now()->modify('+99 years'), new \DateTimeImmutable($scheduled['scheduledAt']));
        self::assertSame(['bounced' => 2, 'delayed' => 1], array_map(intval(...), $db->fetchAllKeyValue("SELECT state, COUNT(*) FROM mail_event WHERE dimension = 'delivery' GROUP BY state ORDER BY state")));

        self::assertInstanceOf(SetActivity::class, $set->parts['newsletter']);

        foreach ([...$set->activity['contacts'], ...$set->parts['newsletter']->subscribers, ...$set->activity['mails']] as $row) {
            self::assertMatchesRegularExpression('/@example\\.(invalid|org)$/D', $row['email']);
        }

        foreach (['SELECT email FROM contact_request', 'SELECT email FROM newsletter_subscriber', 'SELECT address FROM mail_intent', 'SELECT address FROM mail_delivery_report'] as $query) {
            foreach ($db->fetchFirstColumn($query) as $address) {
                self::assertMatchesRegularExpression('/@example\\.(invalid|org)$/D', $address);
            }
        }

        // A real, confirmed operator subscriber remains selectable; every demo status is excluded.
        $now = self::getContainer()->get(Clock::class)->now();
        $operator = new Subscriber(Uuid::v7()->toRfc4122(), 'operator-reader@example.org', 'en', 'v1', $now);
        $operator->adoptConsent($now);
        $em->persist($operator);
        $contact = new ContactRequest(Uuid::v7()->toRfc4122(), 'Operator example', 'operator-contact@example.org', 'Operator enquiry', 'Keep this enquiry.', 'en', ContactRequestStatus::New, hash('sha256', 'operator'), hash('sha256', 'enquiry'), [], $now);
        $em->persist($contact);
        $campaign = new Campaign(Uuid::v7()->toRfc4122(), 'Operator campaign', [], 'operator', $now);
        $em->persist($campaign);
        $em->flush();
        $audience = self::getContainer()->get(CampaignAudience::class);
        $target = new CampaignTarget();
        self::assertSame(['en' => 1], $audience->perLocale($target));
        self::assertSame([$operator->id], array_column($audience->after('', 50, $target), 'id'));

        foreach ($em->getRepository(Subscriber::class)->findAll() as $subscriber) {
            self::assertSame($operator->id === $subscriber->id, $audience->isConfirmed($subscriber->id));
        }

        $tables = ['contact_request', 'contact_reply', 'contact_activity', 'newsletter_subscriber', 'newsletter_consent', 'newsletter_list', 'newsletter_list_member', 'newsletter_segment', 'newsletter_campaign', 'newsletter_campaign_recipient', 'mail_intent', 'mail_event', 'mail_delivery_report'];
        $snapshot = [];

        foreach ($tables as $table) {
            $snapshot[$table] = $db->fetchAllAssociative('SELECT * FROM ' . $table . ' ORDER BY id');
        }
        self::assertSame('unchanged', $demo->load('mini', false));

        foreach ($snapshot as $table => $rows) {
            self::assertSame($rows, $db->fetchAllAssociative('SELECT * FROM ' . $table . ' ORDER BY id'));
        }

        // An edit is restored by overwrite, rather than merely preserving matching IDs.
        $new = $em->find(ContactRequest::class, $set->uuid('contact', 'new'));
        self::assertInstanceOf(ContactRequest::class, $new);
        $new->changeStatus(ContactRequestStatus::Done);
        $em->flush();
        // An operator can remove a demo membership and add it back under a fresh ID.
        $lists = self::getContainer()->get(NewsletterLists::class);
        $subscriberId = $set->uuid('activity-subscriber', 'confirmed');
        $lists->replace($subscriberId, [], $now);
        $lists->replace($subscriberId, [$set->uuid('newsletter-list', 'studio'), $set->uuid('newsletter-list', 'workshops')], $now);
        $em->clear();
        self::assertSame('replaced', $demo->load('mini', true));

        foreach ($snapshot as $table => $rows) {
            self::assertSame(\count($rows), (int) $db->fetchOne('SELECT COUNT(*) FROM ' . $table), $table);
        }
        $em->clear();
        $new = $em->find(ContactRequest::class, $set->uuid('contact', 'new'));
        self::assertInstanceOf(ContactRequest::class, $new);
        self::assertSame(ContactRequestStatus::New, $new->status());
        self::assertNotNull($em->find(Campaign::class, $campaign->id));
        self::assertNotNull($em->find(Subscriber::class, $operator->id));
        self::assertNotNull($em->find(ContactRequest::class, $contact->id));
        self::assertSame(['en' => 1], $audience->perLocale($target));
        self::assertSame(0, (self::getContainer()->get(PlanCampaignSending::class))());
        // There is no availability column: every queued intent and every expired sending claim can be picked up.
        self::assertSame(0, (int) $db->fetchOne("SELECT COUNT(*) FROM mail_intent WHERE status IN ('queued', 'sending')"));

        foreach ($em->getRepository(MailIntent::class)->findAll() as $intent) {
            self::assertSame([], $intent->payload() ?? []);
            self::assertNull($intent->snapshotPath());
        }
        self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM mail_archive'));
        self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM messenger_messages'));
        self::assertEmailCount(0);
    }

    public function testActivityAssignmentUsesExistingStaffAndUnsafeDataStopsOverwrite(): void
    {
        $source = self::getContainer()->getParameter('kernel.project_dir') . '/../fixtures/demo/web-agency/activity.json';
        $file = $this->directory . '/mini/activity.json';
        copy($source, $file);
        $em = $this->entities();
        $staff = User::active(Uuid::v7()->toRfc4122(), EmailAddress::fromString('staff@example.invalid'), [Profile::Admin], 'unused-test-hash', 'en', self::getContainer()->get(Clock::class)->now());
        $em->persist($staff);
        $em->flush();
        $demo = $this->demo();
        $demo->load('mini', false);
        $set = DemoSet::read($this->directory, 'mini');
        $request = $em->find(ContactRequest::class, $set->uuid('contact', 'reply-failed'));
        self::assertInstanceOf(ContactRequest::class, $request);
        self::assertSame($staff->id, $request->assigneeId);
        self::assertSame(2, $request->threadOrder);
        $reply = $em->find(ContactReply::class, $set->uuid('contact-reply', 'reply-failed'));
        self::assertInstanceOf(ContactReply::class, $reply);
        self::assertSame(2, $reply->orderKey);
        self::assertSame(2, $em->getRepository(ContactActivity::class)->count([]));

        foreach ($em->getRepository(ContactActivity::class)->findAll() as $activity) {
            self::assertNull($activity->authorId, 'A fictional assignment is authored by the system, never by real staff.');
            self::assertSame($staff->id, $activity->message, 'The eligible staff account remains the assignee.');
        }
        $demo->load('mini', true);
        self::assertSame(1, $em->getRepository(User::class)->count([]));
        self::assertSame(2, $em->getRepository(ContactActivity::class)->count([]));

        file_put_contents($file, str_replace('mara@example.invalid', 'mara@unsafe.test', (string) file_get_contents($file)));

        try {
            $demo->load('mini', true);
            self::fail('Unsafe addresses must stop before removing anything.');
        } catch (\InvalidArgumentException $error) {
            self::assertStringContainsString('example.invalid', $error->getMessage());
        }
        self::assertSame(7, $em->getRepository(ContactRequest::class)->count([]));
        self::assertNotNull($em->find(FixtureLoad::class, $set->receipt));
    }

    public function testEveryDemoCampaignHasDistinctTextsInEveryLanguage(): void
    {
        $set = DemoSet::read(self::getContainer()->getParameter('kernel.project_dir') . '/../fixtures/demo', 'web-agency');

        self::assertInstanceOf(SetActivity::class, $set->parts['newsletter']);

        foreach (BlogContent::LOCALES as $locale) {
            foreach (['subject', 'preheader', 'body'] as $field) {
                $texts = array_map(static fn (array $campaign): string => $campaign['content'][$locale][$field], $set->parts['newsletter']->campaigns);
                self::assertCount(\count($set->parts['newsletter']->campaigns), array_unique($texts), $locale . ': every campaign needs its own ' . $field);
            }
        }
    }

    public function testTheWebAgencyDemoCarriesTaxonomyVisibilityPageBlocksAndInlinePostImages(): void
    {
        $directory = self::getContainer()->getParameter('kernel.project_dir') . '/../fixtures/demo';
        $set = DemoSet::read($directory, 'web-agency');
        self::assertGreaterThanOrEqual(8, \count($set->terms['tags']));
        self::assertCount(3, $set->terms['categories']);
        self::assertSame('Barrierefreiheit', $set->terms['tags']['accessibility']['de'], 'Tags retain their language and umlauts.');
        self::assertSame('loaded', $this->demo($directory)->load('web-agency', false));
        $customers = fn (): array => array_map(fn (string $table): int => (int) $this->entities()->getConnection()->fetchOne('SELECT COUNT(*) FROM ' . $table), ['customer', 'customer_person', 'customer_contact', 'customer_registration']);
        self::assertSame([64, 64, 196, 6], $customers(), 'The command of the set brings the customers of the agency (issue 2868).');
        $blog = $this->blog();
        $posts = array_filter($blog->posts(null, null, null, 0, 100), static fn (Post $post): bool => 'post' === $post->kind);
        self::assertCount(17, $posts);

        $paths = self::getContainer()->get(PageRoutes::class)->paths(true);
        $pages = self::getContainer()->get(ReadPages::class);
        $references = self::getContainer()->get(\App\Core\Media\Application\MediaReferences::class);

        $home = self::getContainer()->get(SiteRepository::class)->settings()?->homePageId;
        self::assertSame($set->uuid('page', 'start'), $home);
        $homes = self::getContainer()->get(PageRoutes::class)->designatedHomePaths($home);
        self::assertEqualsCanonicalizing(BlogContent::LOCALES, array_keys($homes), 'No language falls back to the start page of the starter (#2710).');
        self::assertEquals(
            ['de' => '/de/wissen', 'en' => '/en/insights', 'fr' => '/fr/conseils', 'es' => '/es/consejos', 'it' => '/it/consigli', 'nl' => '/nl/kennis', 'pl' => '/pl/porady'],
            self::getContainer()->get(\App\Core\Site\Application\BlogAddress::class)->paths(),
            'The Blog comes before the developer corner, which is a Blog listing too.',
        );

        foreach (BlogContent::LOCALES as $locale) {
            $start = $pages->resolve($locale, $homes[$locale]);
            self::assertSame($set->texts['start'][$locale]['title'], $start['content']['title']);
            self::assertNotEmpty($start['content']['blocks']);

            foreach ([...$set->header, ...$set->footer] as $entry) {
                self::assertNotEmpty($entry['labels'][$locale]);
            }
            $listing = $pages->resolve($locale, $paths[$set->uuid('page', 'developers')][$locale]);
            self::assertSame(4, $listing['total'], 'The developer corner has its own membership.');

            foreach (['headless-example', 'compose-example', 'api-example'] as $index => $name) {
                $document = $references->publicDocumentByKey($set->mediaKey($name), $locale);
                self::assertNotNull($document);
                self::assertSame('application/gzip', $document['mime']);
                self::assertGreaterThan(0, $document['bytes']);
                $post = self::getContainer()->get(ReadBlog::class)->publishedContent($set->uuid('content', 'developer-' . ($index + 1)), $locale);
                self::assertStringContainsString('href="' . $document['url'] . '"', $post['bodyHtml']);
                self::assertStringNotContainsString('{{document:', $post['bodyHtml']);
            }
            $corner = $pages->resolve($locale, $paths[$set->uuid('page', 'bausteine')][$locale]);
            $cornerHtml = implode('', array_map(
                static fn (array $block): string => $block['fields']['body']['html'] ?? '',
                $corner['content']['blocks'],
            ));
            self::assertStringContainsString('<table>', $cornerHtml);
            $project = self::getContainer()->get(ReadBlog::class)->publishedContent($set->uuid('content', 'blog-3'), $locale);
            self::assertStringContainsString('<details>', $project['bodyHtml']);
            self::assertStringContainsString('<blockquote>', $project['bodyHtml']);
            $checklist = self::getContainer()->get(ReadBlog::class)->publishedContent($set->uuid('content', 'blog-4'), $locale);
            self::assertStringContainsString('type="checkbox"', $checklist['bodyHtml']);
            $relaunch = self::getContainer()->get(ReadBlog::class)->publishedContent($set->uuid('content', 'blog-5'), $locale);
            self::assertStringContainsString('<del>404</del>', $relaunch['bodyHtml']);
            self::assertStringContainsString('<code>URL</code>', $relaunch['bodyHtml']);
            self::assertNull($blog->post($set->uuid('content', 'formatting')));
            self::assertArrayNotHasKey($set->uuid('page', 'formatting'), $paths);
        }

        // A link to a document is stored by its id (#2598): a renamed archive is in the next answer under its new name,
        // and the stored text stays as it was.
        $post = $set->uuid('content', 'developer-1');
        $stored = static fn (): string => array_column($blog->postTranslations($post), null, 'locale')['en']->bodyMarkdown;
        $before = $stored();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $archive = $em->getRepository(MediaAsset::class)->findOneBy(['key' => $set->mediaKey('headless-example')]);
        self::assertInstanceOf(MediaAsset::class, $archive);
        self::assertStringContainsString('](media:' . $archive->id . ')', $before);
        $archive->name('renamed-archive');
        $em->flush();
        $html = self::getContainer()->get(ReadBlog::class)->publishedContent($post, 'en')['bodyHtml'];
        self::assertStringContainsString('/renamed-archive.tgz"', $html);
        self::assertSame($before, $stored());

        foreach ($posts as $post) {
            self::assertNotSame([], $post->categoryIds);
            self::assertGreaterThanOrEqual(2, \count($post->tagIds));
            self::assertLessThanOrEqual(4, \count($post->tagIds));
        }
        $used = array_count_values(array_merge(...array_map(static fn (Post $post): array => $post->tagIds, $posts)));
        self::assertCount(\count($set->terms['tags']), $used, 'Every demo tag is used.');
        self::assertSame([], array_filter($used, static fn (int $count): bool => $count < 2), 'Every tag page lists at least two posts.');
        self::assertSame(\count($set->terms['tags']), \count($blog->terms(TaxonomyType::Tag)));

        $tags = self::getContainer()->get(ReadTaxonomy::class)->pathsForLocale('de', 'tags');
        self::assertCount(\count($set->terms['tags']), $tags, 'Every demo tag has a public path.');
        $post = $blog->post(Uuid::v5(Uuid::fromString('b3a6f0de-5c1e-5a3f-9d3b-6c1f2a0e7d41'), 'web-agency:content:blog-2')->toRfc4122());
        self::assertInstanceOf(Post::class, $post);
        $public = self::getContainer()->get(ReadBlog::class)->publishedContent($post->id, 'de', false);
        self::assertCount(3, $public['tagIds']);
        self::assertCount(1, $public['categoryIds']);
        $list = self::getContainer()->get(ReadTaxonomy::class)->items('tags', 'de');
        self::assertNotSame([], $list['items'] ?? $list);
        self::assertContains('Barrierefreiheit', array_column($list['items'] ?? $list, 'name'));

        $now = self::getContainer()->get(Clock::class)->now();
        $assertPeriods = function () use ($set, $now, $blog): void {
            $post = $blog->post($set->uuid('content', 'blog-1'));
            self::assertInstanceOf(Post::class, $post);
            self::assertNotNull($post->visibleFrom);
            self::assertNotNull($post->visibleUntil);
            self::assertEquals($now->modify('-30 days'), $post->visibleFrom);
            self::assertEquals($now->modify('+3650 days'), $post->visibleUntil);
            self::assertTrue($post->isPublic($now));
            $admin = self::getContainer()->get(ReadBlog::class)->admin('posts', $post->id);
            self::assertSame($post->visibleFrom->format(DATE_ATOM), $admin['visibleFrom']);
            self::assertSame($post->visibleUntil->format(DATE_ATOM), $admin['visibleUntil']);
            self::assertSame($post->id, self::getContainer()->get(ReadBlog::class)->publishedContent($post->id, 'en')['id']);

            $blocks = self::getContainer()->get(BlockStore::class)->find($set->uuid('content', 'geschichte'));
            self::assertCount(3, $blocks);
            self::assertNotNull($blocks[0]->visibleFrom);
            self::assertNotNull($blocks[0]->visibleUntil);
            self::assertSame($set->uuid('block', 'geschichte:0'), $blocks[0]->id);
            self::assertEquals($now->modify('-120 days'), $blocks[0]->visibleFrom);
            self::assertEquals($now->modify('+3650 days'), $blocks[0]->visibleUntil);
            $admin = self::getContainer()->get(ReadBlog::class)->admin('posts', $set->uuid('content', 'geschichte'));
            self::assertSame($blocks[0]->visibleFrom->format(DATE_ATOM), $admin['blocks'][0]['visibleFrom']);
            self::assertSame($blocks[0]->visibleUntil->format(DATE_ATOM), $admin['blocks'][0]['visibleUntil']);

            $paths = self::getContainer()->get(PageRoutes::class)->paths(true);

            foreach (array_keys($set->texts['geschichte']) as $locale) {
                $page = self::getContainer()->get(ReadPages::class)->resolve($locale, $paths[$set->uuid('page', 'geschichte')][$locale]);
                self::assertSame(array_column($blocks, 'id'), array_column($page['content']['blocks'], 'id'));
            }
        };
        $assertPeriods();
        $this->assertWebAgencyPageBlocks($set);
        $this->assertWebAgencyPostImages($set);
        $counts = $this->counts();
        self::assertSame('unchanged', $this->demo($directory)->load('web-agency', false));
        self::assertSame($counts, $this->counts());
        self::assertSame([64, 64, 196, 6], $customers());
        $assertPeriods();
        self::assertSame('replaced', $this->demo($directory)->load('web-agency', true));
        self::assertSame([64, 64, 196, 6], $customers());
        self::assertSame(\count($set->terms['tags']), \count($blog->terms(TaxonomyType::Tag)), 'An overwrite recreates the set terms without duplicates.');
        $assertPeriods();
        $this->assertWebAgencyPageBlocks($set);
        $this->assertWebAgencyPostImages($set);
    }

    public function testMisspelledCategoriesCannotClearAssignmentsOnOverwrite(): void
    {
        $file = $this->directory . '/mini/set.json';
        $manifest = json_decode((string) file_get_contents($file), true, 32, \JSON_THROW_ON_ERROR);
        $manifest['terms'] = ['categories' => ['guides' => ['en' => 'Guides', 'de' => 'Anleitungen']]];
        $manifest['contents'][3]['categories'] = ['guides'];
        file_put_contents($file, json_encode($manifest, \JSON_THROW_ON_ERROR));

        $demo = $this->demo();
        self::assertSame('loaded', $demo->load('mini', false));
        $set = DemoSet::read($this->directory, 'mini');
        $post = $this->blog()->post($set->uuid('content', 'tipp-1'));
        self::assertInstanceOf(Post::class, $post);
        self::assertSame([$set->uuid('term', 'categories:guides')], $post->categoryIds);
        $db = $this->entities()->getConnection();
        $before = TableSnapshot::database($db);
        self::assertNotEmpty(TableSnapshot::table($db, 'fixture_load'));

        $manifest['contents'][3]['catgories'] = $manifest['contents'][3]['categories'];
        unset($manifest['contents'][3]['categories']);
        file_put_contents($file, json_encode($manifest, \JSON_THROW_ON_ERROR));

        try {
            $demo->load('mini', true);
            self::fail('A misspelled field must stop the overwrite.');
        } catch (\InvalidArgumentException $error) {
            self::assertStringContainsString('set.json.contents[3].catgories', $error->getMessage());
        }
        self::assertSame($before, TableSnapshot::database($db));
    }

    public function testAnInvalidTermNameStopsAnOverwriteBeforeAnythingIsRemovedAndAnOperatorChildKeepsItsDemoCategory(): void
    {
        $demo = $this->demo();
        $file = $this->directory . '/mini/set.json';
        $manifest = json_decode((string) file_get_contents($file), true, 32, \JSON_THROW_ON_ERROR);
        $names = ['Guides', 'Anleitungen', 'Poradniki', 'Guides', 'Guías', 'Handleidingen', 'Guide'];
        $manifest['terms'] = ['categories' => ['guides' => $names], 'tags' => ['tip' => ['Tip', 'Tipp', 'Wskazówka', 'Astuce', 'Consejo', 'Tip', 'Consiglio']]];
        $manifest['contents'][3]['categories'] = ['guides'];
        $manifest['contents'][3]['tags'] = ['tip'];
        file_put_contents($file, json_encode($manifest, \JSON_THROW_ON_ERROR));
        self::assertSame('loaded', $demo->load('mini', false));
        $counts = $this->counts();
        $categoryId = Uuid::v5(Uuid::fromString('b3a6f0de-5c1e-5a3f-9d3b-6c1f2a0e7d41'), 'mini:term:categories:guides')->toRfc4122();
        self::assertInstanceOf(Term::class, $this->blog()->term($categoryId));

        $manifest['terms']['tags']['tip'][1] = "Tipp\nzwei";
        file_put_contents($file, json_encode($manifest, \JSON_THROW_ON_ERROR));

        try {
            $demo->load('mini', true);
            self::fail('An invalid term name must stop the overwrite.');
        } catch (\RuntimeException $error) {
            self::assertStringContainsString('nothing was changed', $error->getMessage());
        }
        self::assertSame($counts, $this->counts(), 'Nothing was removed before the stop.');

        $manifest['terms']['tags']['tip'][1] = 'Tipp';
        file_put_contents($file, json_encode($manifest, \JSON_THROW_ON_ERROR));
        $childId = Uuid::v7()->toRfc4122();
        $trees = $this->trees();
        $trees->run(Term::TREE, function () use ($trees, $childId, $categoryId): void {
            $trees->insertChild(Term::TREE, $childId, $categoryId);
            $this->blog()->saveTerm(new Term($childId, 5), [new TermTranslation(Uuid::v7()->toRfc4122(), $childId, 'en', 'Operator child', 'operator-child')]);
        });
        self::assertSame('replaced', $demo->load('mini', true));
        self::assertInstanceOf(Term::class, $this->blog()->term($categoryId), 'A demo category with an operator child stays.');
        $parent = array_find($trees->nodes(Term::TREE), static fn ($node): bool => $node->id === $childId)?->parentId;
        self::assertSame($categoryId, $parent);
    }

    /** @return iterable<string, array{string, list<string>}> */
    public static function freshNewsletterSets(): iterable
    {
        yield 'declared lists' => ['declared', ['demo-mini-news', 'demo-mini-private']];

        yield 'activity lists' => ['activity', ['demo-mini-history']];

        yield 'set reuses the default key' => ['same-key', ['demo-mini-private', 'newsletter']];

        yield 'no declarations' => ['absent', ['newsletter']];

        yield 'empty declarations' => ['empty', ['newsletter']];
    }

    /** @param list<string> $expected */
    #[DataProvider('freshNewsletterSets')]
    public function testFreshSetOwnsItsNewsletterLists(string $source, array $expected): void
    {
        $seed = self::getContainer()->get(DefaultNewsletterListSeeder::class);
        $seed->seed();
        $this->newsletterSet($source);
        $demo = $this->demo();

        foreach ([false, true] as $overwrite) {
            $demo->load('mini', $overwrite);
            $seed->seed();
            $this->entities()->clear();
            self::assertSame($expected, $this->entities()->getConnection()->fetchFirstColumn('SELECT list_key FROM newsletter_list ORDER BY list_key'));
            self::assertNotNull($this->entities()->find(FixtureLoad::class, 'newsletter-default-initialized'), 'The seed receipt survives replacement and prevents recreation.');

            if ('activity' === $source) {
                self::assertSame(1, $this->entities()->getRepository(ListMembership::class)->count([]));
                self::assertSame(1, $this->entities()->getRepository(Campaign::class)->count([]));
            }
        }
    }

    /** @return iterable<string, array{string}> */
    public static function protectedNewsletterLists(): iterable
    {
        foreach (['subscriber', 'campaign', 'segment', 'changed-key', 'changed-names', 'changed-public', 'operator-list', 'deleted'] as $state) {
            yield $state => [$state];
        }
    }

    #[DataProvider('protectedNewsletterLists')]
    public function testSetKeepsUsedOrOperatorOwnedDefaultsAndTheirDeletion(string $state): void
    {
        $em = $this->entities();
        $seed = self::getContainer()->get(DefaultNewsletterListSeeder::class);
        $seed->seed();
        $list = $em->getRepository(NewsletterList::class)->findOneBy(['key' => 'newsletter']);
        self::assertInstanceOf(NewsletterList::class, $list);
        $now = self::getContainer()->get(Clock::class)->now();
        $membership = null;
        $record = null;

        if ('subscriber' === $state) {
            $record = new Subscriber(Uuid::v7()->toRfc4122(), 'protected@example.invalid', 'en', 'test', $now);
            $membership = new ListMembership(Uuid::v7()->toRfc4122(), $list->id, $record->id, $now);
            $em->persist($record);
            $em->persist($membership);
        } elseif ('campaign' === $state) {
            $record = new Campaign(Uuid::v7()->toRfc4122(), 'Operator campaign', ['en' => ['subject' => 'News', 'preheader' => '', 'body' => 'News']], 'operator', $now);
            $record->edit($record->name(), $record->content(), $now, ['lists' => [$list->id], 'segment' => null]);
            $em->persist($record);
        } elseif ('segment' === $state) {
            $record = new Segment(Uuid::v7()->toRfc4122(), 'Operator segment', ['list' => $list->id], $now);
            $em->persist($record);
        } elseif (str_starts_with($state, 'changed-')) {
            $list->change('changed-key' === $state ? 'operator-news' : $list->key(), 'changed-names' === $state ? ['en' => 'Operator name'] : $list->names(), 'changed-public' !== $state);
        } elseif ('operator-list' === $state || 'deleted' === $state) {
            $em->remove($list);
            $em->flush();

            if ('operator-list' === $state) {
                // Even an identical replacement belongs to the operator, not to the seed.
                $list = new NewsletterList(Uuid::v7()->toRfc4122(), $list->key(), $list->names(), $list->isPublic(), $now);
                $em->persist($list);
            }
        }
        $em->flush();
        $this->newsletterSet('declared');
        $demo = $this->demo();

        foreach ([false, true] as $overwrite) {
            $demo->load('mini', $overwrite);
            $seed->seed();
            $em->clear();
            self::assertSame('deleted' === $state ? 2 : 3, $em->getRepository(NewsletterList::class)->count([]));
            self::assertEquals('deleted' === $state ? null : $list, $em->find(NewsletterList::class, $list->id));

            if (null !== $record) {
                self::assertEquals($record, $em->find($record::class, $record->id));
            }

            if ($membership instanceof ListMembership) {
                self::assertNotNull($em->find(ListMembership::class, $membership->id));
            }
        }
    }

    public function testSetListsAreOfferedAndExistingListsSurviveEveryReload(): void
    {
        file_put_contents($this->directory . '/mini/lists.json', json_encode(['lists' => [
            ['id' => 'news', 'names' => ['en' => 'Studio news'], 'public' => true],
            ['id' => 'private', 'names' => ['en' => 'Private'], 'public' => false],
            ['id' => 'existing', 'key' => 'operator-list', 'names' => ['en' => 'Set name'], 'public' => true],
        ]], \JSON_THROW_ON_ERROR));
        $em = $this->entities();
        $now = self::getContainer()->get(Clock::class)->now();
        $existing = new NewsletterList(Uuid::v7()->toRfc4122(), 'operator-list', ['en' => 'Operator name'], false, $now);
        $em->persist($existing);
        $em->flush();
        $demo = $this->demo();
        self::assertSame('loaded', $demo->load('mini', false));
        $set = DemoSet::read($this->directory, 'mini');
        $id = $set->uuid('newsletter-list', 'news');
        $news = $em->find(NewsletterList::class, $id);
        self::assertInstanceOf(NewsletterList::class, $news);
        self::assertSame('demo-mini-news', $news->key());
        self::assertNull($em->find(NewsletterList::class, $set->uuid('newsletter-list', 'existing')));

        // The public sign-up offer uses the real mail-readiness gate, without sending mail.
        $config = ['host' => 'smtp.example.test', 'port' => 587, 'encryption' => 'starttls', 'username' => '', 'password' => null];
        $account = MailAccount::create('Test', 'Test', $config, $config, $now, 'test');
        $account->markSmtpVerified($account->smtpFingerprint());
        self::getContainer()->get(MailAccounts::class)->save($account);
        $offer = self::getContainer()->get(NewsletterPreferencesController::class)->publicLists();
        self::assertSame(['available' => true, 'lists' => [['id' => $id, 'key' => 'demo-mini-news', 'names' => ['en' => 'Studio news']]]], json_decode((string) $offer->getContent(), true, flags: \JSON_THROW_ON_ERROR));

        $news->change('renamed-by-operator', ['en' => 'Edited name'], false);
        $subscriber = new Subscriber(Uuid::v7()->toRfc4122(), 'member@example.org', 'en', 'test', $now);
        $membership = new ListMembership(Uuid::v7()->toRfc4122(), $id, $subscriber->id, $now);
        $em->persist($subscriber);
        $em->persist($membership);
        $em->flush();

        foreach ([[false, 'unchanged'], [true, 'replaced']] as [$overwrite, $result]) {
            self::assertSame($result, $demo->load('mini', $overwrite));
            $em->clear();
            self::assertSame(3, $em->getRepository(NewsletterList::class)->count([]));
            self::assertNotNull($em->find(ListMembership::class, $membership->id), 'Overwrite keeps memberships.');
            $kept = $em->find(NewsletterList::class, $id);
            self::assertInstanceOf(NewsletterList::class, $kept);
            self::assertSame(['renamed-by-operator', ['en' => 'Edited name'], false], [$kept->key(), $kept->names(), $kept->isPublic()]);
            $other = $em->find(NewsletterList::class, $existing->id);
            self::assertInstanceOf(NewsletterList::class, $other);
            self::assertSame([['en' => 'Operator name'], false], [$other->names(), $other->isPublic()]);
        }
    }

    /** Issue 2868: the check before the load asked without the overwrite, so customers that exchanged an address were not restored. */
    public function testTheCustomersOfASetSurviveStaffOverwriteAndPruning(): void
    {
        $demo = $this->demo();
        $this->assertTheCustomersOfASetSurviveStaffOverwriteAndPruning(
            $this->directory . '/mini/customers.json',
            static fn (bool $overwrite): string => $demo->load('mini', $overwrite),
            DemoSet::read($this->directory, 'mini')->uuid(...),
        );
    }

    public function testOverwriteRestoresDemoRecordsAndKeepsEverythingElse(): void
    {
        $demo = $this->demo();
        $demo->load('mini', false);
        $media = $this->entities()->getRepository(MediaAsset::class)->findOneBy(['key' => 'demo-mini-about']);
        self::assertInstanceOf(MediaAsset::class, $media);
        $mediaId = $media->id;

        // An operator edits a demo entry, adds a child below the demo Group and writes an unrelated post.
        $group = array_find($this->entries()->entries(), static fn (NavigationEntry $entry): bool => 'group' === $entry->targetType);
        self::assertInstanceOf(NavigationEntry::class, $group);
        $this->entries()->save(new NavigationEntry($group->id, ['de' => 'Umbenannt', 'en' => 'Renamed'], 'group', '', true, false, $group->address));
        $operatorChild = Uuid::v7()->toRfc4122();
        $trees = self::getContainer()->get(Trees::class);
        $this->pages()->run(fn () => $trees->run('nav:main', function () use ($trees, $group, $operatorChild): void {
            $trees->insertChild('nav:main', $operatorChild, $group->id);
            $this->entries()->save(new NavigationEntry($operatorChild, ['de' => 'Eigener Eintrag', 'en' => 'Own entry'], 'link', 'https://example.org/own'));
        }));
        $operatorPost = $this->operatorPost('eigener-beitrag');
        $this->blog()->post(Uuid::v5(Uuid::fromString('b3a6f0de-5c1e-5a3f-9d3b-6c1f2a0e7d41'), 'mini:content:about')->toRfc4122());
        $before = $this->counts();

        self::assertSame('replaced', $demo->load('mini', true));

        $labels = array_column($this->headerLabels(), 'de');
        self::assertContains('Über uns', $labels, 'The demo Group is restored.');
        self::assertNotContains('Umbenannt', $labels);
        self::assertContains('Eigener Eintrag', $labels, 'An operator child of a demo Group moves up and stays.');
        self::assertInstanceOf(Post::class, $this->blog()->post($operatorPost), 'Operator content stays.');
        self::assertSame($mediaId, $this->entities()->getRepository(MediaAsset::class)->findOneBy(['key' => 'demo-mini-about'])?->id, 'An unchanged demo image is kept.');
        self::assertSame($before, $this->counts());
    }

    public function testForeignSlugStopsTheLoadBeforeAnythingChanges(): void
    {
        $this->operatorPost('erste-meldung');
        $counts = $this->counts();

        try {
            $this->demo()->load('mini', false);
            self::fail('A slug of another record must stop the load.');
        } catch (\RuntimeException $error) {
            self::assertStringContainsString('already in use', $error->getMessage());
        }
        self::assertSame($counts, $this->counts());
        self::assertNull($this->entities()->find(FixtureLoad::class, 'demo-mini-v1'));
    }

    public function testARouteOfAnotherPageStopsTheLoadBeforeAnythingIsWritten(): void
    {
        $demo = $this->demo();
        $this->pages()->run(fn () => self::getContainer()->get(Trees::class)->run('nav:main', function (): void {
            $this->pages()->fence();
            $owner = Uuid::v7()->toRfc4122();
            self::getContainer()->get(Trees::class)->insertChild('nav:main', $owner);
            $this->entries()->save(new NavigationEntry($owner, ['en' => 'Taken'], 'managed', $page = Uuid::v7()->toRfc4122()));
            $this->pages()->save(new ManagedPage($page, $owner, 'listing', ['en' => 'Taken'], ['en' => ['slug' => 'about-us', 'automatic' => false]], null, published: true));
        }));
        $counts = $this->counts();

        try {
            $demo->load('mini', false);
            self::fail('A route in use by another page must stop the load before it writes anything.');
        } catch (\RuntimeException $error) {
            self::assertStringContainsString('/en/about-us', $error->getMessage());
        }
        self::assertSame($counts, $this->counts(), 'Nothing was written.');
    }

    public function testMediaWithTheKeyOfTheSetButFromElsewhereIsNeverDeleted(): void
    {
        $foreign = new MediaAsset(Uuid::v7()->toRfc4122(), hash('sha256', 'something else'));
        $foreign->key = 'demo-mini-about';
        $this->entities()->persist($foreign);
        $this->entities()->flush();
        $id = $foreign->id;

        foreach ([false, true] as $overwrite) {
            try {
                $this->demo()->load('mini', $overwrite);
                self::fail('Media of another origin under the key of the set must stop the load.');
            } catch (\RuntimeException $error) {
                self::assertStringContainsString('does not belong to this set', $error->getMessage());
            }
            self::assertNotNull($this->entities()->find(MediaAsset::class, $id), 'The foreign asset stays, with and without overwrite.');
        }
    }

    public function testForeignMediaKeyAndReservedRouteWordsStopAnOverwriteBeforeAnythingIsRemoved(): void
    {
        $demo = $this->demo();
        $demo->load('mini', false);
        $media = $this->entities()->getRepository(MediaAsset::class)->findOneBy(['key' => 'demo-mini-about']);
        self::assertInstanceOf(MediaAsset::class, $media);
        $media->key = null;
        $this->entities()->flush();
        $foreign = new MediaAsset(Uuid::v7()->toRfc4122(), hash('sha256', 'other'));
        $foreign->key = 'demo-mini-about';
        $this->entities()->persist($foreign);
        $this->entities()->flush();
        $counts = $this->counts();

        try {
            $demo->load('mini', true);
            self::fail('A foreign asset under the key must stop the overwrite before it removes anything.');
        } catch (\RuntimeException $error) {
            self::assertStringContainsString('does not belong to this set', $error->getMessage());
        }
        self::assertSame($counts, $this->counts(), 'Nothing was removed.');
    }

    /** @return iterable<string, array{string}> */
    public static function reservedRouteSegments(): iterable
    {
        yield 'localized legal' => ['datenschutz'];

        yield 'newsletter' => ['newsletter'];

        yield 'build-out parameter' => ['project-reserved'];
    }

    #[DataProvider('reservedRouteSegments')]
    public function testARouteThatStartsWithAReservedWordIsRefusedUpFront(string $slug): void
    {
        $set = $this->directory . '/rsv';
        new Filesystem()->mkdir([$set . '/content']);
        file_put_contents($set . '/set.json', json_encode(['name' => 'rsv', 'receipt' => 'demo-rsv-v1', 'contents' => [['id' => 'legal', 'kind' => 'page', 'status' => 'published', 'daysAgo' => 1, 'image' => null]], 'header' => [['id' => 'legal', 'type' => 'page', 'content' => 'legal', 'labels' => ['de' => 'Recht']]], 'footer' => []], \JSON_THROW_ON_ERROR));
        $this->text($set, 'legal', 'de', 'Recht', $slug, 'Alt');
        self::getContainer()->get(NavigationSeeder::class)->seed();
        $counts = $this->counts();

        try {
            $this->demo()->load('rsv', false);
            self::fail('A reserved first segment must be refused.');
        } catch (\RuntimeException $error) {
            self::assertStringContainsString('is reserved', $error->getMessage());
        }
        self::assertSame($counts, $this->counts());
    }

    public function testPartialRecordsWithoutAReceiptNeedOverwrite(): void
    {
        $demo = $this->demo();
        $demo->load('mini', false);
        $entities = $this->entities();
        $receipt = $entities->find(FixtureLoad::class, 'demo-mini-v1');
        self::assertNotNull($receipt);
        $entities->remove($receipt);
        $entities->flush();

        try {
            $demo->load('mini', false);
            self::fail('Partial records need --overwrite.');
        } catch (\RuntimeException $error) {
            self::assertStringContainsString('--overwrite', $error->getMessage());
        }
    }

    public function testImagesNeverReachTheMediaWorkerAndAFailedLeftoverIsRepairedOnARerun(): void
    {
        $queue = self::getContainer()->get('messenger.transport.media');
        self::assertInstanceOf(DoctrineTransport::class, $queue);
        $queued = $queue->getMessageCount();
        $demo = $this->demo();
        $demo->load('mini', false);
        self::assertSame($queued, $queue->getMessageCount(), 'The loader converts in its own process: a running media worker finds nothing to convert.');

        // A failed earlier run (the worker raced it): same key, same bytes, never ready. The rerun repairs it without overwrite.
        $asset = $this->entities()->getRepository(MediaAsset::class)->findOneBy(['key' => 'demo-mini-about']);
        self::assertInstanceOf(MediaAsset::class, $asset);
        $failedId = $asset->id;
        $receipt = $this->entities()->find(FixtureLoad::class, 'demo-mini-v1');
        self::assertNotNull($receipt);
        $this->entities()->remove($receipt);
        $asset->markFailed('image_invalid');
        $this->entities()->flush();
        $this->entities()->clear();

        self::assertSame('replaced', $demo->load('mini', true));
        $repaired = $this->entities()->getRepository(MediaAsset::class)->findOneBy(['key' => 'demo-mini-about']);
        self::assertInstanceOf(MediaAsset::class, $repaired);
        self::assertSame('ready', $repaired->status);
        self::assertNotSame($failedId, $repaired->id, 'The failed leftover was replaced, not reused.');
        self::assertSame($queued, $queue->getMessageCount());
    }

    public function testAFailedLeftoverBlocksNothingEvenWithoutOverwriteAndForeignBytesStillDo(): void
    {
        $demo = $this->demo();
        $file = $this->directory . '/mini/media/about.jpg';
        $leftover = new MediaAsset(Uuid::v7()->toRfc4122(), (string) hash_file('sha256', $file));
        $leftover->key = 'demo-mini-about';
        $leftover->markFailed('image_invalid');
        $this->entities()->persist($leftover);
        $this->entities()->flush();

        self::assertSame('loaded', $demo->load('mini', false));
        self::assertSame('ready', $this->entities()->getRepository(MediaAsset::class)->findOneBy(['key' => 'demo-mini-about'])?->status);
    }

    public function testImagesLandInThematicFoldersThatAreReusedAndNeverTouchOperatorFolders(): void
    {
        $folders = self::getContainer()->get(MediaFolders::class);
        $operator = (string) ($folders->change(null, ['name' => 'Operator', 'parentId' => null])['id'] ?? '');
        $this->demo()->load('mini', false);
        $asset = $this->entities()->getRepository(MediaAsset::class)->findOneBy(['key' => 'demo-mini-about']);
        self::assertInstanceOf(MediaAsset::class, $asset);
        self::assertSame('Bilder', $asset->folder?->name);
        self::assertSame('Studio', $asset->folder->parent?->name, 'The folders are nested: Studio/Bilder.');
        $count = $this->entities()->getRepository(MediaFolder::class)->count([]);

        // The operator moves the image away; an overwrite puts it back into the same folder without creating another.
        $asset->folder = $this->entities()->find(MediaFolder::class, $operator);
        $this->entities()->flush();
        $this->demo()->load('mini', true);
        $again = $this->entities()->getRepository(MediaAsset::class)->findOneBy(['key' => 'demo-mini-about']);
        self::assertSame('Bilder', $again?->folder?->name);
        self::assertSame($count, $this->entities()->getRepository(MediaFolder::class)->count([]));
        self::assertNotNull($this->entities()->find(MediaFolder::class, $operator), 'An operator folder stays.');
    }

    public function testTheHeaderKeepsTheOrderOfTheSetAndAListingShowsOnlyItsOwnSection(): void
    {
        $this->demo()->load('mini', false);
        $pages = self::getContainer()->get(ReadPages::class);

        $blog = $pages->resolve('de', 'wissen');
        self::assertSame(['Zweiter Tipp', 'Erster Tipp'], array_column($blog['items'], 'title'), 'The Blog listing holds the blog posts, newest first, and no News post.');
        self::assertSame('First tip', $pages->resolve('en', 'insights')['items'][0]['title']);
        self::assertSame('Erster Tipp', $pages->resolve('de', 'wissen/erster-tipp')['content']['title'], 'A post lives below the listing of its own section.');
        $news = $pages->resolve('de', 'neuigkeiten');
        self::assertSame(['Erste Meldung'], array_column($news['items'], 'title'), 'The News listing holds no blog post.');

        // the order of the top level: the set's entries in their order, the hidden start entries and the seeded Contact last
        $entries = [];

        foreach ($this->entries()->entries() as $entry) {
            $entries[$entry->id] = $entry;
        }
        $nodes = $this->trees()->nodes(NavigationEntry::TREE);
        $top = min([99, ...array_map(static fn (\App\Core\Shared\Domain\TreePosition $node): int => $node->depth, $nodes)]);
        $nodes = array_filter($nodes, static fn (\App\Core\Shared\Domain\TreePosition $node): bool => $node->depth === $top);
        usort($nodes, static fn ($a, $b): int => $a->lft <=> $b->lft);
        $visible = array_values(array_filter(array_map(static fn (\App\Core\Shared\Domain\TreePosition $node): ?string => $entries[$node->id]->visible ? $entries[$node->id]->labels['de'] : null, $nodes), static fn (?string $label): bool => null !== $label));
        self::assertSame(['Über uns', 'Fachwissen', 'Neuigkeiten', 'Kontakt'], $visible);
    }

    public function testGalleryImagesLandInTheirFolderAndThePlaceholdersBecomeLibraryIds(): void
    {
        $this->demo()->load('mini', false);
        $one = $this->entities()->getRepository(MediaAsset::class)->findOneBy(['key' => 'demo-mini-bild-1']);
        $two = $this->entities()->getRepository(MediaAsset::class)->findOneBy(['key' => 'demo-mini-bild-2']);
        self::assertInstanceOf(MediaAsset::class, $one);
        self::assertInstanceOf(MediaAsset::class, $two);
        self::assertNotNull($one->releasedProfile, 'A gallery image is released, so it is public.');
        $body = self::getContainer()->get(ReadPages::class)->resolve('de', 'wissen/zweiter-tipp')['content']['bodyHtml'];
        self::assertStringNotContainsString('{{media', $body);
        self::assertStringContainsString($one->id, $body);
        self::assertStringContainsString($two->id, $body);
        self::assertSame('Galerie', $one->folder?->name);
        self::assertSame($one->folder, $two->folder);
    }

    /** No alt text is made up from a title or a file name (#2598): the picture is loaded, and the load says what is missing. */
    public function testAPictureWithoutAnAltTextIsLoadedButNotReleasedAndTheLoadSaysSo(): void
    {
        unlink($this->directory . '/mini/media/bild-2.jpg.json');
        self::assertSame('loaded', $this->demo()->load('mini', false));
        $assets = $this->entities()->getRepository(MediaAsset::class);
        $described = $assets->findOneBy(['key' => 'demo-mini-bild-1']);
        $bare = $assets->findOneBy(['key' => 'demo-mini-bild-2']);
        self::assertInstanceOf(MediaAsset::class, $described);
        self::assertInstanceOf(MediaAsset::class, $bare);
        self::assertSame(['de' => 'Bild eins', 'en' => 'Picture one'], $described->alt);
        self::assertNotNull($described->releasedProfile);
        self::assertSame([[], 'ready', null, null], [$bare->alt, $bare->status, $bare->releasedProfile, $bare->publicName]);
        self::assertContains('Media bild-2 has no alt text and was not released.', self::getContainer()->get(DemoSetReport::class)->notices('mini'));
        self::assertNotContains('Media bild-1 has no alt text and was not released.', self::getContainer()->get(DemoSetReport::class)->notices('mini'));
        // The page is public all the same and shows the described picture only.
        $body = self::getContainer()->get(ReadPages::class)->resolve('de', 'wissen/zweiter-tipp')['content']['bodyHtml'];
        self::assertStringContainsString($described->id, $body);
        self::assertStringNotContainsString($bare->id, $body);
    }

    public function testAGalleryWorksInAManagedPageToo(): void
    {
        $this->demo()->load('mini', false);
        $one = $this->entities()->getRepository(MediaAsset::class)->findOneBy(['key' => 'demo-mini-bild-1']);
        self::assertInstanceOf(MediaAsset::class, $one);
        $body = self::getContainer()->get(ReadPages::class)->resolve('de', 'ueber-uns/ueber-das-studio')['content']['bodyHtml'];
        self::assertStringNotContainsString('{{media', $body);
        self::assertStringContainsString($one->id, $body);
    }

    public function testTheWebAgencyInsightsPageIsAChildOfAboutUsWithEightGalleryImages(): void
    {
        $set = DemoSet::read(self::getContainer()->getParameter('kernel.project_dir') . '/../fixtures/demo', 'web-agency');
        $about = array_find($set->header, static fn (array $node): bool => 'ueber-uns' === $node['id']);
        self::assertIsArray($about);
        $child = array_find($about['children'] ?? [], static fn (array $node): bool => 'einblicke' === $node['id']);
        self::assertIsArray($child);
        self::assertSame(['page', 'einblicke'], [$child['type'], $child['content']]);
        self::assertSame(['de' => 'Einblicke', 'en' => 'Insights'], array_intersect_key($child['labels'], ['de' => 1, 'en' => 1]));
        $content = array_find($set->contents, static fn (array $row): bool => 'einblicke' === $row['id']);
        self::assertIsArray($content);
        self::assertSame(['page', 'published', 'Über uns/Einblicke'], [$content['kind'], $content['status'], $content['folder']]);
        self::assertNotNull($content['image'], 'The card on the overview has a teaser image.');

        $names = array_keys(array_filter($set->gallery, static fn (array $image): bool => 'Über uns/Einblicke' === $image['folder']));
        self::assertCount(8, $names);

        foreach (['de', 'en'] as $locale) {
            $body = $set->texts['einblicke'][$locale]['body'];
            self::assertStringContainsString('```bx-gallery', $body, 'The ' . $locale . ' text has the gallery block.');
            $gallery = json_decode(trim(explode('```', explode('```bx-gallery', $body)[1])[0]), true, 512, \JSON_THROW_ON_ERROR);
            self::assertTrue($gallery['lightbox'] ?? false, 'The ' . $locale . ' gallery enables the lightbox.');
            $items = $gallery['items'];
            self::assertSame($names, array_map(static fn (array $item): string => substr($item['id'], \strlen('{{media:'), -2), $items));
            self::assertSame([], array_filter($items, static fn (array $item): bool => '' === trim((string) $item['alt'])), 'Every gallery image has an alt text.');
        }
    }

    public function testEveryWebAgencyImageHasGermanAndEnglishLibraryMetadata(): void
    {
        $root = self::getContainer()->getParameter('kernel.project_dir') . '/../fixtures/demo';
        $items = array_values(array_filter(DemoSet::read($root, 'web-agency')->mediaItems(), static fn (array $item): bool => '' !== $item['file']));
        self::assertNotEmpty($items);
        $media = realpath($root . '/web-agency/media');
        self::assertIsString($media);
        self::assertEqualsCanonicalizing(glob($media . '/*.jpg'), array_column($items, 'file'));

        foreach ($items as $item) {
            foreach (['title', 'alt', 'caption'] as $field) {
                foreach (['de', 'en'] as $locale) {
                    self::assertNotSame('', trim($item[$field][$locale] ?? ''), $item['id'] . '.' . $field . '.' . $locale);
                }
            }
        }
    }

    public function testSidecarMetadataReachesContentAndGalleryAssets(): void
    {
        $metadata = ['title' => ['de' => 'Im Studio', 'en' => 'At the studio'], 'alt' => ['de' => 'Ein Tisch im Büro.', 'en' => 'A table in the office.'], 'caption' => ['de' => 'Das fiktive Studio.', 'en' => 'The fictional studio.']];

        foreach (['about', 'bild-1'] as $name) {
            file_put_contents($this->directory . '/mini/media/' . $name . '.jpg.json', json_encode(['metadata' => $metadata], \JSON_THROW_ON_ERROR));
        }
        $demo = $this->demo();
        self::assertSame('loaded', $demo->load('mini', false));

        foreach (['about', 'bild-1'] as $name) {
            $asset = $this->entities()->getRepository(MediaAsset::class)->findOneBy(['key' => 'demo-mini-' . $name]);
            self::assertInstanceOf(MediaAsset::class, $asset);

            foreach ($metadata as $field => $translations) {
                self::assertEquals($translations, $asset->{$field});
            }
        }

        // Invalid metadata must stop overwrite before removing the existing content or media.
        file_put_contents($this->directory . '/mini/media/bild-1.jpg.json', '{"metadata":{"title":{"en":""}}}');
        $before = $this->counts();

        try {
            $demo->load('mini', true);
            self::fail('Invalid sidecar metadata must stop an overwrite.');
        } catch (\InvalidArgumentException) {
            self::assertSame($before, $this->counts());
        }
    }

    public function testASetWithAFileNameUsesItAndASetWithoutOneFollowsTheRule(): void
    {
        $sidecar = $this->directory . '/mini/media/about.jpg.json';
        file_put_contents($sidecar, json_encode(['metadata' => ['fileName' => 'studio-team', 'title' => ['de' => 'Im Studio']]], \JSON_THROW_ON_ERROR));
        $demo = $this->demo();
        self::assertSame('loaded', $demo->load('mini', false));
        $asset = fn (string $name): MediaAsset => $this->entities()->getRepository(MediaAsset::class)->findOneBy(['key' => 'demo-mini-' . $name]) ?? self::fail('Missing demo media ' . $name);
        $named = $asset('about');
        self::assertSame('studio-team', $named->publicName);
        self::assertMatchesRegularExpression('#/studio-team-\d+\.webp$#D', (string) $named->toItem()['publicUrl']);
        $ruled = $asset('bild-1');
        self::assertNotNull($ruled->releasedProfile);
        $names = self::getContainer()->get(ReleaseName::class);
        self::assertSame($names->preview($ruled->kind, $ruled->title, $ruled->alt, $ruled->key, $ruled->filename, $names->locale()), $ruled->publicName, 'Without a file name the loader sends the name of the rule with the release.');
        self::assertNotSame('', $ruled->publicName);
        $record = json_decode((string) file_get_contents(self::getContainer()->getParameter('app.media_dir') . '/private/' . $named->id . '/record.json'), true, flags: \JSON_THROW_ON_ERROR);
        self::assertSame('studio-team', $record['publicName']);

        // The set owns the name it gives: a new one moves the address at the next load, a removed one changes nothing.
        file_put_contents($sidecar, json_encode(['metadata' => ['fileName' => 'the-studio', 'title' => ['de' => 'Im Studio']]], \JSON_THROW_ON_ERROR));
        $demo->load('mini', true);
        $this->entities()->clear();
        self::assertSame([$named->id, 'the-studio'], [$asset('about')->id, $asset('about')->publicName]);
        file_put_contents($sidecar, json_encode(['metadata' => ['title' => ['de' => 'Ganz anders']]], \JSON_THROW_ON_ERROR));
        $demo->load('mini', true);
        $this->entities()->clear();
        self::assertSame('the-studio', $asset('about')->publicName, 'A new title does not change the name.');

        // The last one has the form of a name, but the library refuses it as contact data: it stops the load like the others.
        foreach (['Studio Team', 'studio--team', '../studio', '', 7, str_repeat('a', 81), 'ausgabe-05-2026-06'] as $invalid) {
            file_put_contents($sidecar, json_encode(['metadata' => ['fileName' => $invalid]], \JSON_THROW_ON_ERROR));
            $before = $this->counts();

            try {
                $demo->load('mini', true);
                self::fail('An invalid file name must stop an overwrite.');
            } catch (\InvalidArgumentException) {
                self::assertSame($before, $this->counts());
            }
        }
        $this->entities()->clear();
        self::assertSame('the-studio', $asset('about')->publicName);
    }

    public function testTheHiddenSeededBlogIsUnpublishedAndLeavesTheSitemap(): void
    {
        $this->demo()->load('mini', false);
        $seeded = array_find($this->pages()->all(), static fn ($page): bool => 'listing' === $page->kind && 'blog' === ($page->slugs['en']['slug'] ?? null));
        self::assertNotNull($seeded);
        self::assertFalse($seeded->published, 'The empty seeded Blog listing is withdrawn.');
        $paths = array_column(self::getContainer()->get(ReadPages::class)->sitemap(), 'path');
        self::assertContains('/en/about-us/about-the-studio', $paths, 'The sitemap lists the demo pages.');
        self::assertNotContains('/en/blog', $paths);
        self::assertNotContains('/de/blog', $paths);
    }

    public function testAnUnknownOrMalformedMediaPlaceholderStopsAnOverwriteBeforeAnythingIsRemoved(): void
    {
        $demo = $this->demo();
        $demo->load('mini', false);
        $counts = $this->counts();
        $file = $this->directory . '/mini/content/tipp-2.de.md';
        $good = (string) file_get_contents($file);

        foreach (['{{media:bild-9}}', '{{media:Bild 1}}', '{{media:bild-1'] as $bad) {
            file_put_contents($file, str_replace('{{media:bild-1}}', $bad, $good));

            try {
                $demo->load('mini', true);
                self::fail('A bad placeholder must stop the load.');
            } catch (\InvalidArgumentException $error) {
                self::assertStringContainsString('media placeholder', $error->getMessage());
            }
            self::assertSame($counts, $this->counts(), 'Nothing was removed.');
        }
    }

    public function testAnOverwriteReplacesARerenderedGalleryImage(): void
    {
        $demo = $this->demo();
        $demo->load('mini', false);
        $before = $this->entities()->getRepository(MediaAsset::class)->findOneBy(['key' => 'demo-mini-bild-1']);
        self::assertInstanceOf(MediaAsset::class, $before);
        $hash = $before->hash;
        $image = imagecreatetruecolor(1200, 800);
        imagefilledrectangle($image, 0, 0, 1200, 800, (int) imagecolorallocate($image, 200, 10, 10));
        imagejpeg($image, $this->directory . '/mini/media/bild-1.jpg', 85);

        self::assertSame('replaced', $demo->load('mini', true));
        $after = $this->entities()->getRepository(MediaAsset::class)->findOneBy(['key' => 'demo-mini-bild-1']);
        self::assertInstanceOf(MediaAsset::class, $after);
        self::assertNotSame($hash, $after->hash);
    }

    public function testAnOverwriteStopsBeforeAnyChangeWhenEditorContentUsesAnImageItWouldReplaceAndAFreeSetIsReplacedFully(): void
    {
        $demo = $this->demo();
        $demo->load('mini', false);
        $assets = $this->entities()->getRepository(MediaAsset::class);
        $about = $assets->findOneBy(['key' => 'demo-mini-about']);
        $gallery = $assets->findOneBy(['key' => 'demo-mini-bild-1']);
        self::assertInstanceOf(MediaAsset::class, $about);
        self::assertInstanceOf(MediaAsset::class, $gallery);
        $hashes = [$about->hash, $gallery->hash];
        $editor = Uuid::v7()->toRfc4122();
        // The editor's page uses the gallery image, the second image the loader would replace (new bytes below).
        $this->blog()->savePost(new Post($editor, [], 'published', self::getContainer()->get(Clock::class)->now()->modify('-1 day'), $gallery->id), [new PostTranslation(Uuid::v7()->toRfc4122(), $editor, 'de', 'Eigene Seite', 'eigene-seite', 'Text', 'Inhalt.')]);

        foreach (['about', 'bild-1'] as $name) {
            $image = imagecreatetruecolor(1200, 800);
            imagefilledrectangle($image, 0, 0, 1200, 800, (int) imagecolorallocate($image, 10, 10, 200));
            imagejpeg($image, $this->directory . '/mini/media/' . $name . '.jpg', 85);
        }
        $counts = $this->counts();

        try {
            $demo->load('mini', true);
            self::fail('An image used by editor content must stop the overwrite.');
        } catch (\RuntimeException $error) {
            self::assertStringContainsString('does not belong to this set', $error->getMessage());
        }
        $this->entities()->clear();
        self::assertSame($counts, $this->counts(), 'Nothing was removed or added.');
        self::assertSame($hashes, [$assets->findOneBy(['key' => 'demo-mini-about'])?->hash, $assets->findOneBy(['key' => 'demo-mini-bild-1'])?->hash], 'Both images keep their bytes, also the one that was free.');

        // The editor lets go of the image: the same overwrite now replaces the whole set.
        $this->entities()->createQuery('UPDATE ' . Post::class . ' p SET p.teaserMediaId = NULL WHERE p.id = :id')->setParameter('id', $editor)->execute();
        $this->entities()->clear();
        self::assertSame('replaced', $demo->load('mini', true));
        self::assertNotSame($hashes[0], $assets->findOneBy(['key' => 'demo-mini-about'])?->hash);
        self::assertNotSame($hashes[1], $assets->findOneBy(['key' => 'demo-mini-bild-1'])?->hash);
    }

    public function testAnOverwriteReplacesAKeyedImageTheSetCreatedThatNoContentUses(): void
    {
        $demo = $this->demo();
        $demo->load('mini', false);

        // no post or page reads the gallery image any more (a code page reads it by key only)
        $this->entities()->createQuery('UPDATE ' . PostTranslation::class . " t SET t.bodyMarkdown = ''")->execute();
        $this->entities()->clear();
        $before = $this->entities()->getRepository(MediaAsset::class)->findOneBy(['key' => 'demo-mini-bild-1']);
        self::assertInstanceOf(MediaAsset::class, $before);
        $hash = $before->hash;
        $media = $this->entities()->getRepository(MediaAsset::class)->count([]);
        $image = imagecreatetruecolor(1200, 800);
        imagefilledrectangle($image, 0, 0, 1200, 800, (int) imagecolorallocate($image, 10, 200, 10));
        imagejpeg($image, $this->directory . '/mini/media/bild-1.jpg', 85);

        self::assertSame('replaced', $demo->load('mini', true));
        $after = $this->entities()->getRepository(MediaAsset::class)->findOneBy(['key' => 'demo-mini-bild-1']);
        self::assertInstanceOf(MediaAsset::class, $after);
        self::assertNotSame($hash, $after->hash);
        self::assertSame($media, $this->entities()->getRepository(MediaAsset::class)->count(['trashed' => false]));
        $superseded = $this->entities()->find(MediaAsset::class, $before->id);
        self::assertInstanceOf(MediaAsset::class, $superseded);
        self::assertTrue($superseded->trashed, 'The superseded asset is retained in trash.');
    }

    public function testTheWebAgencySetKeepsItsHeaderOrderAndSplitsBlogAndNews(): void
    {
        $set = DemoSet::read(self::getContainer()->getParameter('kernel.project_dir') . '/../fixtures/demo', 'web-agency');
        $labels = array_map(static fn (array $node): string => $node['labels']['de'], array_filter($set->header, static fn (array $node): bool => $node['visible'] ?? true));
        self::assertSame(['Leistungen', 'Über uns', 'Blog', 'Entwickler-Ecke', 'News'], array_values($labels), 'Contact follows from the seeded entry; there is no Start item.');
        $listing = array_column(array_filter($set->header, static fn (array $node): bool => 'listing' === $node['type']), 'listing', 'id');
        self::assertSame(['blog' => 'blog', 'developers' => 'blog', 'news' => 'news'], $listing);
        self::assertSame('developers', array_find($set->header, static fn (array $node): bool => 'developers' === $node['id'])['section'] ?? null);

        $sections = ['blog' => [], 'developers' => [], 'news' => []];

        foreach ($set->contents as $content) {
            if ('post' === $content['kind']) {
                $sections[$content['listing']][] = $content['id'];
                self::assertArrayHasKey('de', $set->texts[$content['id']], 'Every post has a German text.');

                if ('blog' === $content['listing']) {
                    self::assertSame('Blog/2026', $content['folder']);
                }

                if ('developers' === $content['listing']) {
                    self::assertNull($content['image'], 'Code examples have no teaser image.');
                } else {
                    self::assertNotNull($content['image'], 'Every Blog and News post has an image.');
                }
            }
        }
        self::assertCount(8, $sections['blog'], 'Blog: expert articles only.');
        self::assertCount(4, $sections['developers'], 'Developer corner: three downloadable code examples and the moving blocks.');
        self::assertCount(5, $sections['news'], 'News: company updates.');
        self::assertSame([], array_filter($sections['blog'], static fn (string $id): bool => !str_starts_with($id, 'blog-')));
        self::assertSame([], array_filter($sections['developers'], static fn (string $id): bool => !str_starts_with($id, 'developer-')));
        self::assertSame([], array_filter($sections['news'], static fn (string $id): bool => !str_starts_with($id, 'news-')));
    }

    public function testTheStartPageBecomesTheSiteHomeAndTheSeededEntriesAreHidden(): void
    {
        $this->demo()->load('mini', false);
        $c = self::getContainer();
        $site = $c->get(GetSite::class)();
        $about = array_find($this->pages()->all(), static fn ($page): bool => 'page' === $page->kind && 'ueber-das-studio' === ($page->slugs['de']['slug'] ?? null));
        self::assertNotNull($about);
        self::assertSame($about->id, $c->get(SiteRepository::class)->settings()?->homePageId);
        self::assertSame('ueber-uns/ueber-das-studio', $site['home']['paths']['de'] ?? null);
        self::assertFalse($site['home']['starter'], 'the set designated a home with public paths: no presentation page (#1998)');

        $visible = array_filter($this->entries()->entries(), static fn (NavigationEntry $entry): bool => $entry->visible);
        $targets = array_map(static fn (NavigationEntry $entry): string => $entry->targetType . ':' . $entry->targetValue, $visible);
        self::assertNotContains('page:', $targets, 'The seeded Home entry is hidden.');
        $blog = array_filter($this->entries()->entries(), static fn (NavigationEntry $entry): bool => 'Blog' === ($entry->labels['en'] ?? null));
        self::assertNotSame([], $blog);
        self::assertSame([], array_filter($blog, static fn (NavigationEntry $entry): bool => $entry->visible), 'The seeded Blog entry is hidden.');
        self::assertContains('Neuigkeiten', array_column(array_map(static fn (NavigationEntry $entry): array => $entry->labels, $visible), 'de'));
    }

    public function testOperatorDataOfTheSetReplaceTheSeededDemoButNeverAnEditedOperator(): void
    {
        $c = self::getContainer();
        $c->get(OperatorSeeder::class)->seed();
        $this->demo()->load('mini', false);
        $record = $c->get(AdministerOperator::class)->record();
        self::assertIsArray($record);
        self::assertSame('Mini Studio GmbH', $record['legalName']);
        self::assertSame('hallo@mini.example', $record['publicEmail']);
        self::assertSame('Mini Developer', $record['developerCompany']);
        self::assertSame('credit@mini.example', $record['developerEmail']);

        // An operator edit survives a plain reload only through the receipt (no load), and an overwrite restores the set's data.
        $edited = [...$record, 'legalName' => 'Edited GmbH', 'developerCompany' => 'Edited Developer'];
        $c->get(AdministerOperator::class)->replace($edited);
        self::assertSame('unchanged', $this->demo()->load('mini', false));
        self::assertSame('Edited GmbH', $c->get(AdministerOperator::class)->record()['legalName'] ?? null);
        self::assertSame('Edited Developer', $c->get(AdministerOperator::class)->record()['developerCompany'] ?? null);
        $this->demo()->load('mini', true);
        self::assertSame('Mini Studio GmbH', $c->get(AdministerOperator::class)->record()['legalName'] ?? null);
        self::assertSame('Mini Developer', $c->get(AdministerOperator::class)->record()['developerCompany'] ?? null);
    }

    public function testPagesCarryNoDateAndPostsKeepTheirs(): void
    {
        $this->demo()->load('mini', false);
        $pages = self::getContainer()->get(ReadPages::class);
        self::assertNull($pages->resolve('de', 'ueber-uns/ueber-das-studio')['content']['publishedAt']);
        self::assertNotNull($pages->resolve('de', 'neuigkeiten/erste-meldung')['content']['publishedAt']);
    }

    public function testABuildOutSetUnderFixturesProjectLoadsAndChoosesItsHomePage(): void
    {
        $this->writeProjectSet('shop');
        $demo = $this->demo();
        self::assertTrue($demo->known('shop'));
        self::assertSame($this->projectDirectory, $demo->root('shop'));
        self::assertFalse($demo->shadows('shop'));
        self::assertSame('loaded', $demo->load('shop', false));
        self::assertSame('unchanged', $demo->load('shop', false));

        $start = DemoSet::read($this->projectDirectory, 'shop')->uuid('page', 'start');
        self::assertNotNull(array_find($this->pages()->all(), static fn ($page): bool => $page->id === $start));
        self::assertSame($start, self::getContainer()->get(SiteRepository::class)->settings()?->homePageId);
        self::assertSame('replaced', $demo->load('shop', true));
        self::assertSame($start, self::getContainer()->get(SiteRepository::class)->settings()?->homePageId);
    }

    public function testHomeNullClearsTheDesignationOnOverwriteAndNoHomeKeyKeepsIt(): void
    {
        $this->writeProjectSet('shop');
        $demo = $this->demo();
        $demo->load('shop', false);
        $settings = fn (): ?string => self::getContainer()->get(SiteRepository::class)->settings()?->homePageId;
        self::assertNotNull($settings());

        $file = $this->projectDirectory . '/shop/set.json';
        $manifest = json_decode((string) file_get_contents($file), true, 32, \JSON_THROW_ON_ERROR);
        unset($manifest['home']);
        file_put_contents($file, json_encode($manifest, \JSON_THROW_ON_ERROR));
        $demo->load('shop', true);
        self::assertNotNull($settings(), 'A set without a home key keeps the designation.');

        $manifest['home'] = null;
        file_put_contents($file, json_encode($manifest, \JSON_THROW_ON_ERROR));
        $demo->load('shop', true);
        self::assertNull($settings(), '"home": null clears the designation on overwrite.');
    }

    public function testTheHomePageOfASetMustBeAPublishedPage(): void
    {
        $this->writeProjectSet('shop');
        $file = $this->projectDirectory . '/shop/set.json';

        foreach (['news-1' => 'a post', 'draft' => 'a draft', 'tipp-2' => 'a post', 'orphan' => 'unplaced'] as $home => $why) {
            $manifest = json_decode((string) file_get_contents($file), true, 32, \JSON_THROW_ON_ERROR);
            $manifest['home'] = $home;
            file_put_contents($file, json_encode($manifest, \JSON_THROW_ON_ERROR));

            try {
                $this->demo()->load('shop', false);
                self::fail('The home page may not be ' . $why . '.');
            } catch (\InvalidArgumentException $error) {
                self::assertStringContainsString('home', $error->getMessage());
            }
        }
    }

    public function testAProjectSetWinsOverAStarterSetOfTheSameName(): void
    {
        $this->writeProjectSet('mini');
        $demo = $this->demo();
        self::assertSame($this->projectDirectory, $demo->root('mini'));
        self::assertTrue($demo->shadows('mini'));
        self::assertSame('loaded', $demo->load('mini', false));
        self::assertNotNull($this->entities()->find(FixtureLoad::class, 'project-mini-v1'));
        self::assertNull($this->entities()->find(FixtureLoad::class, 'demo-mini-v1'));
    }

    public function testMediaReferencesOutsideTheMediaFolderAreRefusedAndNothingIsImported(): void
    {
        $outside = sys_get_temp_dir() . '/basic-outside-' . bin2hex(random_bytes(4));
        copy($this->directory . '/mini/media/about.jpg', $outside . '.jpg');
        $this->writeProjectSet('shop');
        $set = $this->projectDirectory . '/shop';
        $before = \count($this->entities()->getRepository(MediaAsset::class)->findAll());
        $cases = ['relative traversal' => '../../' . basename($outside), 'absolute path' => $outside, 'subfolder' => 'a/b', 'upper case' => 'About'];

        foreach ($cases as $label => $reference) {
            foreach (['image', 'gallery'] as $field) {
                $manifest = json_decode((string) file_get_contents($set . '/set.json'), true, 32, \JSON_THROW_ON_ERROR);

                if ('image' === $field) {
                    $manifest['contents'][0]['image'] = $reference;
                } else {
                    $manifest['gallery'][0]['id'] = $reference;
                }
                file_put_contents($set . '/set.json', json_encode($manifest, \JSON_THROW_ON_ERROR));

                try {
                    $this->demo()->load('shop', false);
                    self::fail($label . ' in ' . $field . ' must be refused.');
                } catch (\InvalidArgumentException $error) {
                    self::assertStringContainsString('Invalid', $error->getMessage(), $label);
                }
                $manifest['contents'][0]['image'] = 'about';
                $manifest['gallery'][0]['id'] = 'bild-1';
                file_put_contents($set . '/set.json', json_encode($manifest, \JSON_THROW_ON_ERROR));
            }
        }
        self::assertSame($before, \count($this->entities()->getRepository(MediaAsset::class)->findAll()));
        unlink($outside . '.jpg');
    }

    public function testASymbolicLinkInTheMediaFolderIsRefused(): void
    {
        $outside = sys_get_temp_dir() . '/basic-outside-' . bin2hex(random_bytes(4)) . '.jpg';
        copy($this->directory . '/mini/media/about.jpg', $outside);
        $this->writeProjectSet('shop');
        unlink($this->projectDirectory . '/shop/media/about.jpg');
        symlink($outside, $this->projectDirectory . '/shop/media/about.jpg');
        $before = \count($this->entities()->getRepository(MediaAsset::class)->findAll());

        try {
            $this->demo()->load('shop', false);
            self::fail('A symbolic link must be refused.');
        } catch (\InvalidArgumentException $error) {
            self::assertStringContainsString('symbolic link', $error->getMessage());
        } finally {
            unlink($outside);
        }
        self::assertSame($before, \count($this->entities()->getRepository(MediaAsset::class)->findAll()));
    }

    public function testTheNameDemoIsReservedForTheBlogDemo(): void
    {
        $this->writeProjectSet('shop');
        new Filesystem()->mirror($this->projectDirectory . '/shop', $this->projectDirectory . '/demo');
        self::assertFalse($this->demo()->known('demo'));
    }

    public function testASetNameCannotEscapeTheSetRoots(): void
    {
        self::assertFalse($this->demo()->known('../mini'));
        self::assertFalse($this->demo()->known('Mini'));
    }

    public function testABlocksFileLoadsRendersThroughThePublicApiAndFollowsTheLanguages(): void
    {
        $this->writeBlocks('about', [
            ['type' => 'text', 'translations' => ['de' => ['body' => 'Ein **Text** mit Blocks.'], 'en' => ['body' => 'A **text** with blocks.']]],
            ['type' => 'x-demo', 'shared' => ['more' => '/de/kontakt', 'variant' => 'dark'], 'translations' => ['de' => ['heading' => 'Willkommen', 'cards' => [['title' => 'Eins', 'photo' => '{{media:bild-1}}']]], 'en' => ['heading' => 'Welcome']], 'omittedIn' => ['en']],
        ]);
        $demo = $this->demo();
        self::assertSame('loaded', $demo->load('mini', false));

        $pages = self::getContainer()->get(ReadPages::class);
        $de = $pages->resolve('de', 'ueber-uns/ueber-das-studio')['content']['blocks'];
        self::assertSame(['text', 'x-demo'], array_column($de, 'type'));
        self::assertSame('Willkommen', $de[1]['fields']['heading']);
        self::assertSame('dark', $de[1]['variant']);
        self::assertNotSame([], $de[1]['fields']['cards'][0]['photo']['variants'], 'A placeholder in a block resolves to the public renditions of the keyed set image.');
        self::assertSame(['text'], array_column($pages->resolve('en', 'about-us/about-the-studio')['content']['blocks'], 'type'), 'A block omitted in a language is not public there.');
        self::assertStringContainsString('Ein Absatz', $pages->resolve('de', 'ueber-uns/ueber-das-studio')['content']['bodyHtml'], 'The Markdown body stays next to the blocks.');

        $ids = array_column($de, 'id');
        self::assertSame('unchanged', $demo->load('mini', false));
        self::assertSame('replaced', $demo->load('mini', true));
        self::assertSame($ids, array_column($pages->resolve('de', 'ueber-uns/ueber-das-studio')['content']['blocks'], 'id'), 'Blocks keep their stable IDs on an overwrite.');
    }

    public function testAPagePlaceholderResolvesToThePageOfTheSetPerLanguageAndABadOneStopsTheLoad(): void
    {
        $this->writeBlocks('about', [['type' => 'x-pagelink', 'shared' => ['target' => '{{page:about}}'], 'translations' => ['de' => ['heading' => 'Hierher'], 'en' => ['heading' => 'Here']]]]);
        self::assertSame('loaded', $this->demo()->load('mini', false));

        $pages = self::getContainer()->get(ReadPages::class);
        $de = $pages->resolve('de', 'ueber-uns/ueber-das-studio')['content']['blocks'][0]['fields']['target'];
        $en = $pages->resolve('en', 'about-us/about-the-studio')['content']['blocks'][0]['fields']['target'];

        self::assertSame(['href' => '/de/ueber-uns/ueber-das-studio', 'title' => 'Studio'], $de);
        self::assertSame(['href' => '/en/about-us/about-the-studio', 'title' => 'Studio'], $en);

        $counts = $this->counts();

        foreach (['{{page:nowhere}}' => 'nowhere', '{{page:about' => 'malformed', '01a1d900-e538-7e1c-9841-a23c0fc193d9' => 'target'] as $bad => $expected) {
            $this->writeBlocks('about', [['type' => 'x-pagelink', 'shared' => ['target' => $bad], 'translations' => ['de' => ['heading' => 'Hierher']]]]);

            try {
                $this->demo()->load('mini', true);
                self::fail('A bad page reference must stop the load.');
            } catch (\Throwable $error) {
                self::assertStringContainsString($expected, $error->getMessage());
            }
            $this->entities()->clear();
            self::assertSame($counts, $this->counts(), 'Nothing was changed.');
        }
    }

    public function testExternalLinksUseTheSameConstraintBeforeImportAndOnLoad(): void
    {
        foreach (['https://example.org/source', 'HTTPS://example.org/source'] as $href) {
            $this->writeBlocks('about', [['type' => 'x-external', 'shared' => ['source' => $href, 'optional' => '']]]);
            self::assertContains($this->demo()->load('mini', true), ['loaded', 'replaced']);
            $set = DemoSet::read($this->directory, 'mini');
            $blocks = self::getContainer()->get(BlockStore::class)->find($set->uuid('content', 'about'));
            self::assertSame($href, $blocks[0]->shared['source']);
            self::assertArrayNotHasKey('optional', $blocks[0]->shared);
        }
        $counts = $this->counts();

        foreach (['/path', 'http://example.org', 'javascript:alert(1)', ''] as $href) {
            $this->writeBlocks('about', [['type' => 'x-external', 'shared' => ['source' => $href]]]);

            try {
                $this->demo()->load('mini', true);
                self::fail('A non-HTTPS destination must stop the load.');
            } catch (\RuntimeException $error) {
                self::assertStringContainsString('blocks.0.shared.source ' . ('' === $href ? 'required' : 'invalid_link'), $error->getMessage());
            }
            $this->entities()->clear();
            self::assertSame($counts, $this->counts(), 'Invalid links must not change stored data.');
        }
    }

    public function testAnUnknownOrInvalidBlockStopsTheLoadBeforeAnythingChanges(): void
    {
        $counts = $this->counts();
        $cases = [
            'x-gone'        => [['type' => 'x-gone', 'shared' => new \stdClass()]],
            'invalid_link'  => [['type' => 'x-demo', 'shared' => ['more' => 'javascript:alert(1)'], 'translations' => ['de' => ['heading' => 'Hallo']]]],
            'unknown_field' => [['type' => 'text', 'shared' => ['html' => '<b>x</b>'], 'translations' => ['de' => ['body' => 'Text']]]],
        ];

        foreach ($cases as $expected => $blocks) {
            $this->writeBlocks('about', $blocks);

            try {
                $this->demo()->load('mini', false);
                self::fail('An invalid block must stop the load.');
            } catch (\RuntimeException $error) {
                self::assertStringContainsString($expected, $error->getMessage());
            }
            $this->entities()->clear();
            self::assertSame($counts, $this->counts(), 'Nothing was written.');
        }
    }

    public function testInvalidVisibilityPeriodsStopAnOverwriteBeforeRemoval(): void
    {
        $demo = $this->demo();
        self::assertSame('loaded', $demo->load('mini', false));
        $set = DemoSet::read($this->directory, 'mini');
        $counts = $this->counts();
        $post = $this->blog()->post($set->uuid('content', 'tipp-1'));
        $file = $this->directory . '/mini/set.json';
        $original = (string) file_get_contents($file);
        $manifest = json_decode($original, true, 32, \JSON_THROW_ON_ERROR);
        $manifest['contents'][3]['visibleFromDays'] = 5;
        $manifest['contents'][3]['visibleUntilDays'] = 5;
        file_put_contents($file, json_encode($manifest, \JSON_THROW_ON_ERROR));

        try {
            $demo->load('mini', true);
            self::fail('An empty post visibility window must stop an overwrite.');
        } catch (\InvalidArgumentException $error) {
            self::assertStringContainsString('visibility end', $error->getMessage());
        }
        self::assertSame($counts, $this->counts());
        self::assertEquals($post, $this->blog()->post($set->uuid('content', 'tipp-1')));
        file_put_contents($file, $original);
        $this->writeBlocks('about', [['type' => 'text', 'visibleFrom' => self::getContainer()->get(Clock::class)->now()->modify('+1 day')->format(DATE_ATOM), 'visibleUntilDays' => 0, 'translations' => ['de' => ['body' => 'Text'], 'en' => ['body' => 'Text']]]]);

        try {
            $demo->load('mini', true);
            self::fail('A reversed block visibility window must stop an overwrite.');
        } catch (\RuntimeException $error) {
            self::assertStringContainsString('visibleUntil not_after_from', $error->getMessage());
        }
        self::assertSame($counts, $this->counts());
        self::assertEquals($post, $this->blog()->post($set->uuid('content', 'tipp-1')));
    }

    public function testALiteralMediaIdInABlockStopsAFirstLoadAndAnOverwriteBeforeAnyChange(): void
    {
        $demo = $this->demo();
        $bad = [['type' => 'x-demo', 'translations' => ['de' => ['heading' => 'Hallo', 'cards' => [['title' => 'Eins', 'photo' => '01a1d900-e538-7e1c-9841-a23c0fc193d9']]]]]];
        $this->writeBlocks('about', $bad);
        $counts = $this->counts();

        try {
            $demo->load('mini', false);
            self::fail('A literal media ID must stop the first load.');
        } catch (\RuntimeException $error) {
            self::assertStringContainsString('photo', $error->getMessage());
            self::assertStringContainsString('Nothing was changed', $error->getMessage());
        }
        $this->entities()->clear();
        self::assertSame($counts, $this->counts(), 'No image was imported either.');

        $this->writeBlocks('about', [['type' => 'text', 'translations' => ['de' => ['body' => 'Gut.']]]]);
        $demo->load('mini', false);
        $loaded = $this->counts();
        $receipt = $this->entities()->find(FixtureLoad::class, 'demo-mini-v1');
        self::assertNotNull($receipt);
        $this->writeBlocks('about', $bad);

        try {
            $demo->load('mini', true);
            self::fail('A literal media ID must stop an overwrite.');
        } catch (\RuntimeException $error) {
            self::assertStringContainsString('photo', $error->getMessage());
        }
        $this->entities()->clear();
        self::assertSame($loaded, $this->counts(), 'Posts, pages, header and footer are all still there.');
        self::assertNotNull($this->entities()->find(FixtureLoad::class, 'demo-mini-v1'), 'The receipt stays.');
    }

    public function testABlockIdUsedTwiceOrAReservedValueStopsAnOverwriteBeforeAnythingIsRemoved(): void
    {
        $demo = $this->demo();
        $demo->load('mini', false);
        $loaded = $this->counts();
        $same = '0190aaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee';

        foreach (['reuses a block ID' => [$same, $same], 'reserved ID' => ['00000000-0000-4000-8000-000000000000', null]] as $expected => [$first, $second]) {
            $this->writeBlocks('about', [['id' => $first, 'type' => 'text', 'translations' => ['de' => ['body' => 'Eins']]]]);
            $this->writeBlocks('draft', null === $second ? [] : [['id' => $second, 'type' => 'text', 'translations' => ['de' => ['body' => 'Zwei']]]]);

            try {
                $demo->load('mini', true);
                self::fail('An overwrite with a bad block ID must stop.');
            } catch (\RuntimeException $error) {
                self::assertStringContainsString($expected, $error->getMessage());
            }
            $this->entities()->clear();
            self::assertSame($loaded, $this->counts(), 'Posts, pages, header, footer and media are unchanged.');
            self::assertNotNull($this->entities()->find(FixtureLoad::class, 'demo-mini-v1'), 'The receipt stays.');
        }
    }

    public function testATooLongTitleOrABadNavigationLabelStopsAnOverwriteBeforeAnythingIsRemoved(): void
    {
        $demo = $this->demo();
        $demo->load('mini', false);
        $loaded = $this->counts();
        $file = $this->directory . '/mini/content/news-1.de.md';
        $good = (string) file_get_contents($file);
        $manifest = (string) file_get_contents($this->directory . '/mini/set.json');

        foreach (['title' => static fn (): int|false => file_put_contents($file, str_replace('"title":"Erste Meldung"', '"title":"' . str_repeat('x', 201) . '"', $good)), 'label' => fn (): int|false => file_put_contents($this->directory . '/mini/set.json', str_replace('"Neuigkeiten"', '"' . str_repeat('y', 121) . '"', $manifest))] as $change) {
            $change();

            try {
                $demo->load('mini', true);
                self::fail('An invalid record must stop the overwrite.');
            } catch (\RuntimeException $error) {
                self::assertStringContainsString('nothing was changed', $error->getMessage());
            }
            $this->entities()->clear();
            self::assertSame($loaded, $this->counts(), 'Posts, pages, header and footer are unchanged.');
            self::assertNotNull($this->entities()->find(FixtureLoad::class, 'demo-mini-v1'), 'The receipt stays.');
            file_put_contents($file, $good);
            file_put_contents($this->directory . '/mini/set.json', $manifest);
        }
    }

    /** @return iterable<string, array{string, callable(array<string, mixed>, string): array<string, mixed>}> */
    public static function inconsistentSets(): iterable
    {
        yield 'duplicate node id' => ['two nodes with the id', static function (array $set): array {
            $set['header'][1]['id'] = 'news';

            return $set;
        }];

        yield 'node id of a listing member' => ['member post', static function (array $set): array {
            $set['header'][0]['id'] = 'news-1';

            return $set;
        }];

        yield 'two listings of one section' => ['same section', static function (array $set): array {
            $set['header'][1]['listing'] = 'news';

            return $set;
        }];

        yield 'listing in the footer' => ['is a listing', static function (array $set): array {
            $set['footer'][] = ['id' => 'foot-news', 'type' => 'listing', 'listing' => 'news', 'labels' => ['de' => 'Fuss', 'en' => 'Foot']];

            return $set;
        }];

        yield 'footer page collides with a header route' => ['is used by both', static function (array $set): array {
            $set['header'][2]['slugs'] = ['de' => 'entwurf', 'en' => 'draft'];
            $set['footer'][] = ['id' => 'foot-draft', 'type' => 'page', 'content' => 'draft', 'labels' => ['de' => 'Entwurf', 'en' => 'Draft']];

            return $set;
        }];

        yield 'footer page with a reserved slug' => ['is reserved', static function (array $set, string $directory): array {
            $file = $directory . '/content/draft.de.md';
            file_put_contents($file, str_replace('"slug":"entwurf"', '"slug":"datenschutz"', (string) file_get_contents($file)));
            $set['footer'][] = ['id' => 'foot-draft', 'type' => 'page', 'content' => 'draft', 'labels' => ['de' => 'Entwurf', 'en' => 'Draft']];

            return $set;
        }];

        yield 'footer group named like a header group' => ['is used by both', static function (array $set): array {
            $set['footer'][] = ['id' => 'foot-group', 'type' => 'group', 'labels' => ['de' => 'Über uns', 'en' => 'About us']];

            return $set;
        }];

        yield 'group with explicit slugs that the write ignores' => ['is used by both', static function (array $set): array {
            $set['header'][0]['labels'] = ['de' => 'Wissen', 'en' => 'Knowledge'];
            $set['header'][0]['slugs'] = ['de' => 'zzz', 'en' => 'zzz'];

            return $set;
        }];

        yield 'page below a builtin node has a top-level route' => ['is used by both', static function (array $set): array {
            $set['header'][2]['slugs'] = ['de' => 'entwurf', 'en' => 'draft'];
            $set['header'][] = ['id' => 'kontakt', 'type' => 'builtin', 'value' => 'contact', 'labels' => ['de' => 'Kontakt', 'en' => 'Contact'], 'children' => [['id' => 'sub-draft', 'type' => 'page', 'content' => 'draft', 'labels' => ['de' => 'Entwurf', 'en' => 'Draft']]]];

            return $set;
        }];

        yield 'sibling slugs collide' => ['is used by both', static function (array $set): array {
            $set['header'][2]['slugs'] = ['de' => 'wissen', 'en' => 'insights'];

            return $set;
        }];
    }

    /** @param callable(array<string, mixed>, string): array<string, mixed> $change */
    #[DataProvider('inconsistentSets')]
    public function testAnInconsistentSetStopsAnOverwriteBeforeAnythingIsRemoved(string $expected, callable $change): void
    {
        $demo = $this->demo();
        $demo->load('mini', false);
        $loaded = $this->counts();
        $file = $this->directory . '/mini/set.json';
        file_put_contents($file, json_encode($change(json_decode((string) file_get_contents($file), true, 32, \JSON_THROW_ON_ERROR), $this->directory . '/mini'), \JSON_THROW_ON_ERROR));

        try {
            $demo->load('mini', true);
            self::fail('An inconsistent set must stop the overwrite.');
        } catch (\RuntimeException $error) {
            self::assertStringContainsString($expected, $error->getMessage());
            self::assertStringContainsString('nothing was changed', $error->getMessage());
        }
        $this->entities()->clear();
        self::assertSame($loaded, $this->counts(), 'Posts, pages, header and footer are unchanged.');
        self::assertNotNull($this->entities()->find(FixtureLoad::class, 'demo-mini-v1'), 'The receipt stays.');
    }

    public function testTwoContentsWithTheSameSlugStopAnOverwriteBeforeAnythingIsRemoved(): void
    {
        $demo = $this->demo();
        $demo->load('mini', false);
        $loaded = $this->counts();
        $file = $this->directory . '/mini/content/news-1.de.md';
        file_put_contents($file, str_replace('"slug":"erste-meldung"', '"slug":"erster-tipp"', (string) file_get_contents($file)));

        try {
            $demo->load('mini', true);
            self::fail('A duplicate slug must stop the overwrite.');
        } catch (\RuntimeException $error) {
            self::assertStringContainsString('same slug "erster-tipp"', $error->getMessage());
        }
        $this->entities()->clear();
        self::assertSame($loaded, $this->counts());
        self::assertNotNull($this->entities()->find(FixtureLoad::class, 'demo-mini-v1'));
    }

    public function testAnOverwriteReplacesTheBlocksOfASetPageAndKeepsTheBlocksOfEditorPages(): void
    {
        $this->writeBlocks('about', [['type' => 'text', 'translations' => ['de' => ['body' => 'Erste Fassung.']]]]);
        $demo = $this->demo();
        $demo->load('mini', false);
        $editor = Uuid::v7()->toRfc4122();
        $this->blog()->savePost(new Post($editor, [], 'published', self::getContainer()->get(Clock::class)->now()->modify('-1 day'), kind: 'page'), [new PostTranslation(Uuid::v7()->toRfc4122(), $editor, 'de', 'Eigene Seite', 'eigene-seite', 'Text', '', bodyOptional: true)]);
        $store = self::getContainer()->get(BlockStore::class);
        $store->replace($editor, [new Block(Uuid::v7()->toRfc4122(), 'text', 1, [], ['de' => ['body' => 'Vom Redakteur.']])]);

        $this->writeBlocks('about', [['type' => 'text', 'translations' => ['de' => ['body' => 'Zweite Fassung.']]]]);
        self::assertSame('replaced', $demo->load('mini', true));

        $own = $store->find(Uuid::v5(Uuid::fromString('b3a6f0de-5c1e-5a3f-9d3b-6c1f2a0e7d41'), 'mini:content:about')->toRfc4122());
        self::assertSame(['Zweite Fassung.'], array_map(static fn (Block $block): mixed => $block->texts['de']['body'], $own));
        self::assertSame(['Vom Redakteur.'], array_map(static fn (Block $block): mixed => $block->texts['de']['body'], $store->find($editor)), 'The blocks of an editor page are never touched.');
    }

    public function testAPageWithoutBodyAndWithoutBlocksIsRefused(): void
    {
        file_put_contents($this->directory . '/mini/content/draft.de.md', "---\n" . json_encode(['title' => 'Entwurf', 'slug' => 'entwurf', 'excerpt' => 'Kurz', 'imageAlt' => 'x'], \JSON_THROW_ON_ERROR) . "\n---\n");
        $this->expectException(\InvalidArgumentException::class);
        $this->demo()->load('mini', false);
    }

    private function assertWebAgencyPostImages(DemoSet $set): void
    {
        $expected = ['blog-1' => ['blog-1', 'webdesign'], 'blog-2' => ['blog-2', 'hosting'], 'blog-3' => ['blog-3', 'einblicke-1']];

        foreach ($expected as $id => $names) {
            self::assertEqualsCanonicalizing(['de', 'en', 'pl', 'fr', 'es', 'nl', 'it'], array_keys($set->texts[$id]));
            self::assertSame([], self::getContainer()->get(BlockStore::class)->find($set->uuid('content', $id)), 'Posts keep their images in Markdown, without structured blocks.');
            $translations = $this->blog()->postTranslations($set->uuid('content', $id));
            self::assertCount(7, $translations);

            foreach ($translations as $translation) {
                $source = $set->texts[$id][$translation->locale]['body'];
                self::assertSame(2, preg_match_all('/```bx-image\n([^\n]+)\n```/', $source, $images), 'Each body uses the Insert image wire format twice.');
                $resolved = $source;

                foreach ($images[1] as $index => $json) {
                    $image = json_decode($json, true, 8, \JSON_THROW_ON_ERROR);
                    self::assertSame(['id', 'align', 'alt'], array_keys($image));
                    self::assertSame('{{media:' . $names[$index] . '}}', $image['id']);
                    self::assertSame('full', $image['align']);
                    self::assertNotSame('', trim($image['alt']), 'Every image has an explicit localized alt in its body.');
                    $asset = $this->entities()->getRepository(MediaAsset::class)->findOneBy(['key' => $set->mediaKey($names[$index])]);
                    self::assertInstanceOf(MediaAsset::class, $asset);
                    $resolved = str_replace($image['id'], $asset->id, $resolved);
                }
                self::assertSame($resolved, $translation->bodyMarkdown, 'The stored body keeps the copy and alt text, replacing only media placeholders.');
                self::assertStringNotContainsString('{{media:', $translation->bodyMarkdown);
                $public = self::getContainer()->get(ReadBlog::class)->publishedContent($translation->postId, $translation->locale);
                self::assertSame(2, substr_count($public['bodyHtml'], '<img '), 'Both inline images render in every language.');
            }
        }
    }

    private function assertWebAgencyPageBlocks(DemoSet $set): void
    {
        $originals = [
            'geschichte' => ['text', 'image', 'text'],
            'team'       => ['textImage', 'text'],
            'webdesign'  => ['textImage', 'text'],
        ];
        $expected = [
            ...$originals,
            'start'      => ['text', 'text', 'textImage', 'textImage', 'textImage', 'text', 'gallery', 'quote', 'text', 'x-demo'],
            'bausteine'  => ['text', 'x-demo', 'x-demo', 'text', 'x-demo', 'text', 'text', 'embed', 'text'],
            'leistungen' => ['text'],
        ];
        self::assertEqualsCanonicalizing(array_keys($expected), array_keys($set->blocks), 'Only managed Pages carry the block demo.');
        $paths = self::getContainer()->get(PageRoutes::class)->paths(true);

        foreach ($expected as $id => $types) {
            $content = array_find($set->contents, static fn (array $content): bool => $id === $content['id']);
            self::assertNotNull($content);
            self::assertSame('page', $content['kind']);
            self::assertEqualsCanonicalizing(['de', 'en', 'pl', 'fr', 'es', 'nl', 'it'], array_keys($set->texts[$id]));

            foreach ($set->blocks[$id] as $block) {
                self::assertEqualsCanonicalizing(array_keys($set->texts[$id]), array_keys($block['translations']));
            }

            foreach ($set->texts[$id] as $locale => $text) {
                self::assertSame('', $text['body'], 'The existing Markdown moved into blocks without a duplicate body.');
                $page = self::getContainer()->get(ReadPages::class)->resolve($locale, $paths[$set->uuid('page', $id)][$locale]);
                self::assertSame('', $page['content']['bodyHtml'], 'A page with blocks permits an empty Markdown body.');
                self::assertSame($types, array_column($page['content']['blocks'], 'type'), 'Every block is public in all seven languages.');
                $sides = array_column(array_filter($page['content']['blocks'], static fn (array $block): bool => 'textImage' === $block['type']), 'variant');
                self::assertSame(['start' => ['right', 'left', 'right'], 'team' => ['left'], 'webdesign' => ['right']][$id] ?? [], $sides, 'The sides of the pictures.');

                foreach ($page['content']['blocks'] as $index => $block) {
                    $source = $set->blocks[$id][$index];
                    $own = $source['translations'][$locale];
                    $fields = $block['fields'];

                    if ('textImage' === $block['type'] || 'image' === $block['type']) {
                        self::assertNotSame('', trim($own['alt']));
                        self::assertSame($own['alt'], $fields['alt']);
                        self::assertNotNull($fields['media'], 'The media placeholder resolves to a released image.');
                        self::assertSame($source['shared']['variant'], $block['variant']);
                    }

                    if ('embed' === $block['type']) {
                        self::assertSame($source['shared']['url'], $fields['url']);
                        self::assertSame($own['title'], $fields['title']);
                        self::assertSame($own['caption'], $fields['caption']);
                    }

                    if ('image' === $block['type']) {
                        self::assertSame('full', $block['variant'], 'The centre example uses the existing full-width image block.');
                        self::assertNotSame('', trim($own['caption']));
                        self::assertSame($own['caption'], $fields['caption']);
                    }

                    if ('gallery' === $block['type']) {
                        self::assertGreaterThanOrEqual(3, \count($fields['images']));
                        self::assertCount(\count($source['shared']['images']), $fields['images']);

                        foreach ($fields['images'] as $at => $image) {
                            self::assertNotSame('', trim($own['images'][$at]['alt']));
                            self::assertSame($own['images'][$at]['alt'], $image['alt']);
                            self::assertNotSame('', trim($own['images'][$at]['caption']));
                            self::assertSame($own['images'][$at]['caption'], $image['caption']);
                            self::assertNotNull($image['media']);
                        }
                    }
                }

                $html = implode('', array_map(static fn (array $block): string => $block['fields']['body']['html'] ?? '', $page['content']['blocks']));
                $contactSlug = ['de' => 'kontakt', 'pl' => 'kontakt', 'es' => 'contacto', 'it' => 'contatti'][$locale] ?? 'contact';
                self::assertStringContainsString('href="/' . $locale . '/' . $contactSlug . '"', $html, 'The contact form link renders in every language.');
                self::assertStringNotContainsString('hallo@lichtfeld.example', html_entity_decode($html));

                if ('en' === $locale && isset($originals[$id])) {
                    self::assertStringContainsString(['geschichte' => 'The Humble Beginning', 'team' => 'Meet the Dormagen Team', 'webdesign' => 'Responsive Design for Every Screen'][$id], $html);
                    self::assertStringContainsString(['geschichte' => 'Our Current Status', 'team' => '<strong>Maya - QA Specialist</strong>', 'webdesign' => 'Project Timeline'][$id], $html, 'Later sections and Markdown formatting survive the move into blocks.');
                    self::assertStringNotContainsString('hallo@lichtfeld.example', html_entity_decode($html));
                    $document = \Dom\HTMLDocument::createFromString($html, \LIBXML_NOERROR);
                    $contacts = $document->querySelectorAll('span.bx-contact[data-kind="email"][data-parts]');
                    self::assertCount(0, $contacts, 'Demo invitations use the contact form rather than a masked email address.');
                }
            }
        }
    }

    /** @return array<string, int> */
    private function counts(): array
    {
        return [
            'posts'        => $this->entities()->getRepository(Post::class)->count([]),
            'translations' => $this->entities()->getRepository(PostTranslation::class)->count([]),
            'pages'        => \count($this->pages()->all()),
            'main'         => \count($this->entries()->entries()),
            'footer'       => \count($this->entries()->entries('nav:footer')),
            'media'        => $this->entities()->getRepository(MediaAsset::class)->count([]),
        ];
    }

    /** @return list<array<string, string>> */
    private function headerLabels(): array
    {
        return array_map(static fn (NavigationEntry $entry): array => $entry->labels, $this->entries()->entries());
    }

    /** @return list<array<string, string>> */
    private function footerLabels(): array
    {
        return array_map(static fn (NavigationEntry $entry): array => $entry->labels, $this->entries()->entries('nav:footer'));
    }

    /** A build-out set: the starter test set copied under fixtures/project/ with its own name, receipt and a start page as home. */
    private function writeProjectSet(string $name): void
    {
        $target = $this->projectDirectory . '/' . $name;
        new Filesystem()->mirror($this->directory . '/mini', $target);
        $manifest = json_decode((string) file_get_contents($target . '/set.json'), true, 32, \JSON_THROW_ON_ERROR);
        $manifest['name'] = $name;
        $manifest['receipt'] = 'project-' . $name . '-v1';
        $manifest['contents'][] = ['id' => 'start', 'kind' => 'page', 'status' => 'published', 'daysAgo' => 1, 'image' => null];
        $manifest['home'] = 'start';
        array_unshift($manifest['header'], ['id' => 'start', 'type' => 'page', 'content' => 'start', 'labels' => ['de' => 'Start', 'en' => 'Start']]);
        file_put_contents($target . '/set.json', json_encode($manifest, \JSON_THROW_ON_ERROR));
        $manifest['contents'][] = ['id' => 'orphan', 'kind' => 'page', 'status' => 'published', 'daysAgo' => 1, 'image' => null];
        file_put_contents($target . '/set.json', json_encode($manifest, \JSON_THROW_ON_ERROR));
        $this->text($target, 'start', 'de', 'Startseite', 'startseite', 'Willkommen');
        $this->text($target, 'orphan', 'de', 'Ohne Platz', 'ohne-platz', 'Nirgends');
    }

    /** @param list<array<string, mixed>> $blocks */
    private function writeBlocks(string $id, array $blocks): void
    {
        file_put_contents($this->directory . '/mini/content/' . $id . '.blocks.json', json_encode($blocks, \JSON_THROW_ON_ERROR));
    }

    private function operatorPost(string $slug): string
    {
        $id = Uuid::v7()->toRfc4122();
        $this->blog()->savePost(new Post($id, [], 'published', self::getContainer()->get(Clock::class)->now()->modify('-1 day')), [new PostTranslation(Uuid::v7()->toRfc4122(), $id, 'de', 'Eigener Beitrag', $slug, 'Text', 'Inhalt des Beitrags.')]);

        return $id;
    }

    private function newsletterSet(string $source): void
    {
        if ('absent' === $source) {
            return;
        }

        if ('activity' === $source) {
            file_put_contents($this->directory . '/mini/activity.json', json_encode([
                'lists'       => [['id' => 'history', 'names' => ['en' => 'History'], 'public' => true]],
                'subscribers' => [['id' => 'reader', 'email' => 'reader@example.invalid', 'locale' => 'en', 'status' => 'confirmed', 'lists' => ['history']]],
            ], \JSON_THROW_ON_ERROR));
            file_put_contents($this->directory . '/mini/campaigns.json', json_encode([
                ['id' => 'draft', 'name' => 'Demo campaign', 'status' => 'draft', 'content' => ['en' => ['subject' => 'News', 'preheader' => '', 'body' => 'News']]],
            ], \JSON_THROW_ON_ERROR));

            return;
        }
        file_put_contents($this->directory . '/mini/lists.json', json_encode(['lists' => 'empty' === $source ? [] : [
            ['id' => 'news', 'key' => 'same-key' === $source ? 'newsletter' : 'demo-mini-news', 'names' => ['en' => 'Studio news'], 'public' => true],
            ['id' => 'private', 'names' => ['en' => 'Private'], 'public' => false],
        ]], \JSON_THROW_ON_ERROR));
    }

    private function demo(?string $directory = null): SetDemo
    {
        $c = self::getContainer();

        return new SetDemo(
            $c->get(BlogRepository::class),
            $c->get(WriteBlog::class),
            $this->entities(),
            $c->get(Trees::class),
            $c->get(PageStore::class),
            $c->get(NavigationStore::class),
            $c->get(PageContentLifecycle::class),
            $c->get(PageRoutes::class),
            $c->get(NavigationSeeder::class),
            $c->get(MediaWriteLock::class),
            $c->get(DemoMedia::class),
            $c->get(Clock::class),
            $c->get(Transaction::class),
            $c->get(SiteRepository::class),
            $c->get(DemoSetOperator::class),
            $c->get(DemoSetReport::class),
            $c->get(BlockCatalog::class),
            $c->get(BlockValidator::class),
            $c->get(BlockStore::class),
            new \App\Core\Fixtures\DemoDocumentLinks($c->get(\App\Core\Content\Application\Blocks\BlockMarkdown::class), $this->entities()),
            $c->get(DemoActivity::class),
            $c->get(TaxonomyRepository::class),
            $c->get(TaxonomySlugs::class),
            $directory ?? $this->directory,
            null === $directory ? $this->projectDirectory : '',
            $c->get(ReservedPaths::class),
        );
    }

    private function entities(): EntityManagerInterface
    {
        return self::getContainer()->get(EntityManagerInterface::class);
    }

    private function trees(): Trees
    {
        return self::getContainer()->get(Trees::class);
    }

    private function entries(): NavigationStore
    {
        return self::getContainer()->get(NavigationStore::class);
    }

    private function pages(): PageStore
    {
        return self::getContainer()->get(PageStore::class);
    }

    private function blog(): BlogRepository
    {
        return self::getContainer()->get(BlogRepository::class);
    }

    private function writeSet(): void
    {
        $set = $this->directory . '/mini';
        new Filesystem()->mkdir([$set . '/content', $set . '/media']);
        $manifest = [
            'name'     => 'mini', 'receipt' => 'demo-mini-v1',
            'contents' => [
                ['id' => 'about', 'kind' => 'page', 'status' => 'published', 'daysAgo' => 30, 'image' => 'about', 'folder' => 'Studio/Bilder'],
                ['id' => 'draft', 'kind' => 'page', 'status' => 'draft', 'daysAgo' => 0, 'image' => null],
                ['id' => 'news-1', 'kind' => 'post', 'status' => 'published', 'daysAgo' => 5, 'image' => null],
                ['id' => 'tipp-1', 'kind' => 'post', 'status' => 'published', 'daysAgo' => 8, 'image' => null, 'listing' => 'blog'],
                ['id' => 'tipp-2', 'kind' => 'post', 'status' => 'published', 'daysAgo' => 2, 'image' => null, 'listing' => 'blog'],
            ],
            'gallery'  => [['id' => 'bild-1', 'folder' => 'Studio/Galerie'], ['id' => 'bild-2', 'folder' => 'Studio/Galerie']],
            'home'     => 'about', 'hideSeeded' => ['home', 'blog'],
            'operator' => [
                ...SetOperatorFixture::record(),
                'tradeName'        => 'Mini Studio',
                'developerCompany' => 'Mini Developer',
                'developerEmail'   => 'credit@mini.example',
            ],
            'header' => [
                ['id' => 'about-group', 'type' => 'group', 'labels' => ['de' => 'Über uns', 'en' => 'About us'], 'children' => [['id' => 'about', 'type' => 'page', 'content' => 'about', 'labels' => ['de' => 'Studio', 'en' => 'Studio']]]],
                ['id' => 'tipps', 'type' => 'listing', 'listing' => 'blog', 'labels' => ['de' => 'Fachwissen', 'en' => 'Expertise'], 'slugs' => ['de' => 'wissen', 'en' => 'insights']],
                ['id' => 'news', 'type' => 'listing', 'listing' => 'news', 'labels' => ['de' => 'Neuigkeiten', 'en' => 'News']],
            ],
            'footer' => [
                ['id' => 'impressum', 'type' => 'builtin', 'value' => 'legal-notice', 'labels' => ['de' => 'Impressum', 'en' => 'Legal notice']],
                ['id' => 'about-footer', 'type' => 'page', 'content' => 'about', 'labels' => ['de' => 'Studio', 'en' => 'Studio']],
            ],
        ];
        file_put_contents($set . '/set.json', json_encode($manifest, \JSON_THROW_ON_ERROR));
        $this->text($set, 'about', 'de', 'Über das Studio', 'ueber-das-studio', 'Ein helles Büro', "\n\n```bx-gallery\n" . json_encode(['items' => [['id' => '{{media:bild-1}}', 'alt' => 'Eins'], ['id' => '{{media:bild-2}}', 'alt' => 'Zwei']]]) . "\n```\n");
        $this->text($set, 'about', 'en', 'About the studio', 'about-the-studio', 'A bright office');
        $this->text($set, 'draft', 'de', 'Entwurf', 'entwurf', 'Ein Entwurf');
        $this->text($set, 'news-1', 'de', 'Erste Meldung', 'erste-meldung', 'Eine Meldung');
        $this->text($set, 'tipp-1', 'de', 'Erster Tipp', 'erster-tipp', 'Ein Tipp');
        $this->text($set, 'tipp-1', 'en', 'First tip', 'first-tip', 'A tip');
        $this->text($set, 'tipp-2', 'de', 'Zweiter Tipp', 'zweiter-tipp', 'Noch ein Tipp', "\n\n```bx-gallery\n" . json_encode(['items' => [['id' => '{{media:bild-1}}', 'alt' => 'Eins'], ['id' => '{{media:bild-2}}', 'alt' => 'Zwei']]]) . "\n```\n");
        // The loader already converts synchronously. Keep its synthetic input at the smallest rendition: this suite
        // tests import/release and data safety; ImageConversionTest covers resizing and the full rendition profile.
        $image = imagecreatetruecolor(160, 100);

        for ($i = 0; $i < 40; ++$i) {
            // Fixed geometry and colours: a random image made the media pipeline's validation reject the first load now and then (#1175).
            imagefilledrectangle($image, ($i * 13) % 140, ($i * 7) % 80, 20 + ($i * 17) % 140, 15 + ($i * 11) % 80, (int) imagecolorallocate($image, ($i * 37) % 256, ($i * 101) % 256, ($i * 173) % 256));
        }
        imagejpeg($image, $set . '/media/about.jpg', 85);
        imagejpeg($image, $set . '/media/bild-1.jpg', 85);
        imagefilledrectangle($image, 0, 0, 80, 50, (int) imagecolorallocate($image, 10, 200, 30));
        imagejpeg($image, $set . '/media/bild-2.jpg', 85);

        // A gallery picture belongs to no content, so its sidecar gives the alt text a release needs (#2598).
        foreach (['bild-1' => ['de' => 'Bild eins', 'en' => 'Picture one'], 'bild-2' => ['de' => 'Bild zwei', 'en' => 'Picture two']] as $name => $alt) {
            file_put_contents($set . '/media/' . $name . '.jpg.json', json_encode(['metadata' => ['alt' => $alt]], \JSON_THROW_ON_ERROR));
        }
    }

    private function text(string $set, string $id, string $locale, string $title, string $slug, string $alt, string $extra = ''): void
    {
        $head = json_encode(['title' => $title, 'slug' => $slug, 'excerpt' => 'Kurztext zu ' . $title, 'imageAlt' => $alt], \JSON_THROW_ON_ERROR|\JSON_UNESCAPED_UNICODE);
        file_put_contents($set . '/content/' . $id . '.' . $locale . '.md', "---\n" . $head . "\n---\nEin Absatz.\n\n## Abschnitt\n\nNoch ein Absatz mit Inhalt.\n" . $extra);
    }
}
