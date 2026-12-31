<?php

declare(strict_types=1);

namespace App\Tests\Integration\Fixtures;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Content\Application\PagePublication;
use App\Core\Content\Application\PageReader;
use App\Core\Content\Application\PublishedPage;
use App\Core\Fixtures\BlogDemo;
use App\Core\Fixtures\QaVolumePages;
use App\Core\Fixtures\QaVolumePlan;
use App\Core\Fixtures\QaVolumeProgress;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Transaction;
use App\Core\Shared\Presentation\Console\SeedCommand;
use App\Tests\Support\ContentV4Kernel;
use App\Tests\Support\MutableClock;
use App\Tests\Support\QaVolumeSession;
use Doctrine\DBAL\Connection;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\HttpKernel\KernelInterface;

#[Group('content-v4')]
final class V4DemoVolumeTest extends ApiTestCase
{
    protected function tearDown(): void
    {
        self::getContainer()->get(EntityManagerInterface::class)->clear();
        parent::tearDown();
        self::getClient(null);
        new \ReflectionMethod(ApiTestCase::class, 'getHttpClient')->invoke(null, null);
        gc_collect_cycles();
        gc_mem_caches();
    }

    public function testBlogDraftsAndAccountlessSchedulingUseTheModel(): void
    {
        self::bootKernel();
        $c = self::getContainer();
        $clock = new MutableClock();
        $c->set(Clock::class, $clock);
        new CommandTester($c->get(SeedCommand::class))->execute([]);
        $demo = $c->get(BlogDemo::class);
        self::assertTrue($demo->load());
        self::assertFalse($demo->load());
        $db = $c->get(Connection::class);
        self::assertSame(26, (int) $db->fetchOne("SELECT COUNT(*) FROM page WHERE type = 'post'"));
        self::assertSame(7, (int) $db->fetchOne("SELECT COUNT(*) FROM page_language_state WHERE state = 'scheduled'"));
        $future = $db->fetchAssociative("SELECT r.path,r.page_id,s.release_plan FROM page_path r JOIN page_language_state s ON s.page_id = r.page_id AND s.locale = r.locale WHERE s.state = 'scheduled' AND r.locale = 'en' AND r.current = TRUE");
        self::assertIsArray($future);
        self::assertSame(['actor' => null, 'ids' => [], 'trusted' => true], json_decode((string) $future['release_plan'], true, 8, JSON_THROW_ON_ERROR));
        $reader = $c->get(PageReader::class);
        self::assertNull($reader->byPath('en', (string) $future['path']));
        $clock->advance(14 * 86400);
        self::assertSame(7, $c->get(PagePublication::class)->promoteDue());
        $page = $reader->byPath('en', (string) $future['path']);
        self::assertInstanceOf(PublishedPage::class, $page);
        self::assertNotEmpty($page->contents);
        self::assertSame(7, (int) $db->fetchOne("SELECT COUNT(*) FROM page p JOIN page_translation t ON t.page_id = p.id LEFT JOIN page_language_state l ON l.page_id = p.id AND l.locale = t.locale WHERE p.type = 'post' AND COALESCE(l.state, 'draft') = 'draft'"));

        foreach ($db->fetchFirstColumn('SELECT id FROM fixture_load') as $receipt) {
            self::assertLessThanOrEqual(64, strlen((string) $receipt));
        }
        self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM blog_post'));
    }

    public function testQaPagesAreHiddenTranslatedDraftsAndKeepTheirReceipts(): void
    {
        self::bootKernel();
        $c = self::getContainer();
        new CommandTester($c->get(SeedCommand::class))->execute([]);
        $plan = new QaVolumePlan($c->get(Clock::class)->now());
        $em = $c->get(EntityManagerInterface::class);
        $progress = new QaVolumeProgress($em, $c->get(Transaction::class), static function (): void {});
        QaVolumeSession::start($progress, $plan, $em);
        $pages = $c->get(QaVolumePages::class);
        $pages->load($plan, $progress);
        $db = $em->getConnection();
        self::assertSame(80, (int) $db->fetchOne("SELECT COUNT(*) FROM page WHERE id NOT IN ('019b0000-0000-7000-8000-000000000001','019b0000-0000-7000-8000-000000000002')"));
        self::assertSame(560, (int) $db->fetchOne("SELECT COUNT(*) FROM page_translation WHERE slug LIKE 'qa-volume-v1-content-%'"));
        self::assertSame(80, (int) $db->fetchOne('SELECT COUNT(*) FROM page p JOIN tree_node n ON n.id = p.node_id JOIN tree_node parent ON parent.id = n.parent_id JOIN navigation_entry e ON e.id = n.id WHERE e.visible = FALSE AND n.depth = 2 AND parent.parent_id IS NOT NULL'));
        $path = $plan->metadata('content', 1)['en']['slug'];
        self::assertNull($c->get(PageReader::class)->byPath('en', $path));
        $ids = $db->fetchFirstColumn('SELECT id FROM page ORDER BY id');
        $pages->load($plan, $progress);
        self::assertSame($ids, $db->fetchFirstColumn('SELECT id FROM page ORDER BY id'));

        foreach ($db->fetchFirstColumn('SELECT id FROM fixture_load') as $receipt) {
            self::assertLessThanOrEqual(64, strlen((string) $receipt));
        }
        self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM blog_post'));
    }

    /** @param array<array-key,mixed> $options */
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ContentV4Kernel('test', true);
    }
}
