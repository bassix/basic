<?php

declare(strict_types=1);

namespace App\Tests\Functional\Fixtures;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Fixtures\BlogUnavailable;
use App\Core\Fixtures\DemoBackup;
use App\Core\Fixtures\DemoSet;
use App\Core\Fixtures\SetDemo;
use App\Core\Fixtures\StarterBlogCommand;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Domain\TreeChildPolicy;
use App\Core\Shared\Presentation\Console\SeedCommand;
use App\Tests\Support\ContentV4Kernel;
use App\Tests\Support\RecordingDemoBackup;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Event\PrePersistEventArgs;
use Doctrine\ORM\Events;
use Doctrine\Persistence\ManagerRegistry;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\HttpKernel\KernelInterface;

final class StarterBlogTest extends ApiTestCase
{
    #[\Override] protected static ?bool $alwaysBootKernel = true;

    /** @return iterable<string,array{bool}> */
    public static function models(): iterable
    {
        yield 'v3' => [false];

        yield 'v4' => [true];
    }

    #[DataProvider('models')]
    public function testFirstSetupAndManualReplacement(bool $v4): void
    {
        $client = self::createClient(['v4' => $v4], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        $container = self::getContainer();
        $db = $container->get(Connection::class);
        $sets = $container->get(SetDemo::class);
        $root = $container->getParameter('kernel.project_dir') . '/../fixtures/demo';
        self::assertNull(new StarterBlogCommand($sets, $db, 'prod', true, $root)->prepare(false));
        self::assertNull(new StarterBlogCommand($sets, $db, 'dev', false, $root)->prepare(false));
        $setup = $this->setupCommand();

        if (!$setup instanceof CommandTester) {
            return;
        }
        $query = $v4 ? "SELECT id,teaser_media_id FROM page WHERE type = 'post'" : "SELECT id,teaser_media_id FROM blog_post WHERE kind = 'post'";
        $table = $v4 ? 'page' : 'blog_post';
        $own = $v4
            ? ['id' => 'my-post', 'node_id' => 'my-node', 'type' => 'post', 'updated_at' => '2026-01-01 00:00:00']
            : ['id' => 'my-post', 'category_ids' => '[]', 'kind' => 'post', 'status' => 'draft'];

        try {
            self::assertSame(0, $setup->execute(['--starter-blog' => 'docker']));
            self::assertStringContainsString('trash', $setup->getDisplay());
            $posts = $db->fetchAllKeyValue($query);
            $set = DemoSet::read($root, 'starter');
            self::assertGreaterThanOrEqual(11, count($posts));
            self::assertCount(count($set->contents), $posts);
            self::assertNotContains(null, $posts);
            self::assertSame(count($posts), $client->request('GET', '/api/pages/de/blog')->toArray()['total']);

            foreach ($set->texts as $texts) {
                $page = $client->request('GET', '/api/pages/de/blog/' . $texts['de']['slug'])->toArray();
                self::assertSame($texts['de']['title'], $v4 ? $page['title'] : $page['content']['title']);
            }
            self::assertSame(0, $setup->execute(['--starter-blog' => 'docker']));
            self::assertStringNotContainsString('starter posts', $setup->getDisplay());
            self::assertSame('unchanged', $sets->load('starter', false));
            $db->insert($table, $own, array_fill_keys(array_keys($own), Types::STRING));
            self::assertSame('replaced', $sets->load('starter', true));
            self::assertEquals($posts + ['my-post' => null], $db->fetchAllKeyValue($query));
            self::assertSame(count($posts), $client->request('GET', '/api/pages/de/blog')->toArray()['total']);

            $db->delete($table, ['id' => 'my-post'], ['id' => Types::STRING]);
            $db->update($table, ['trashed' => true], ['id' => array_key_first($posts)], ['trashed' => Types::BOOLEAN, 'id' => Types::STRING]);
            self::assertSame(0, $setup->execute(['--starter-blog' => 'native']));
            self::assertSame(count($posts) - 1, (int) $db->fetchOne("SELECT COUNT(*) FROM ($query AND trashed = ?) active_posts", [false], [Types::BOOLEAN]));
        } finally {
            $this->cleanMedia($db);
        }
    }

    #[DataProvider('models')]
    public function testRestartAfterPermanentDeletion(bool $v4): void
    {
        self::bootKernel(['v4' => $v4]);
        $setup = $this->setupCommand();

        if (!$setup instanceof CommandTester) {
            return;
        }
        self::assertSame(0, $setup->execute([]));
        $db = self::getContainer()->get(Connection::class);
        $table = $v4 ? 'page' : 'blog_post';
        $own = $v4
            ? ['id' => 'my-post', 'node_id' => 'my-node', 'type' => 'post', 'updated_at' => '2026-01-01 00:00:00']
            : ['id' => 'my-post', 'category_ids' => '[]', 'kind' => 'post', 'status' => 'draft'];
        $db->insert($table, $own, array_fill_keys(array_keys($own), Types::STRING));
        $query = $v4 ? "SELECT id FROM page WHERE type = 'post'" : "SELECT id FROM blog_post WHERE kind = 'post'";

        foreach ([false, true] as $trashed) {
            $db->update($table, ['trashed' => $trashed], ['id' => 'my-post'], ['trashed' => Types::BOOLEAN, 'id' => Types::STRING]);
            self::assertSame(0, $setup->execute(['--starter-blog' => 'native']));
            self::assertSame(['my-post'], $db->fetchFirstColumn($query));
        }
        $db->delete($table, ['id' => 'my-post'], ['id' => Types::STRING]);
        self::assertSame(0, $setup->execute(['--starter-blog' => 'docker']));
        self::assertSame([], $db->fetchFirstColumn($query));
    }

    #[DataProvider('models')]
    public function testUnavailableBlogStopsBeforeWrites(bool $v4): void
    {
        self::bootKernel(['v4' => $v4]);
        $setup = $this->setupCommand();

        if (!$setup instanceof CommandTester) {
            return;
        }
        $container = self::getContainer();
        $load = $container->get(StarterBlogCommand::class)->prepare(false);
        self::assertNotNull($load);
        self::assertSame(0, $setup->execute([]));
        $db = $container->get(Connection::class);
        $states = $container->get(ModuleStates::class);
        $states->save('blog', false);

        foreach (['module', 'trashed', 'header', 'missing'] as $reason) {
            if ('trashed' === $reason) {
                $states->save('blog', true);
                $db->executeStatement($v4 ? "UPDATE page SET trashed = TRUE WHERE type = 'listing'" : "UPDATE managed_page SET published = FALSE WHERE kind = 'listing'");
            } elseif ('header' === $reason) {
                $db->executeStatement($v4 ? "UPDATE page SET trashed = FALSE WHERE type = 'listing'" : "UPDATE managed_page SET published = TRUE WHERE kind = 'listing'");
                $owners = $v4 ? "SELECT node_id FROM page WHERE type = 'listing'" : "SELECT owner_id FROM managed_page WHERE kind = 'listing'";
                $trees = $container->get(Trees::class);
                $nodes = $db->fetchFirstColumn($owners);
                self::assertNotEmpty($nodes);

                foreach ($nodes as $node) {
                    $trees->delete('nav:main', $node, TreeChildPolicy::MoveUp);
                    $trees->insertChild('nav:footer', $node);
                    self::assertNotEmpty($trees->subtree('nav:footer', $node));
                }
            } elseif ('missing' === $reason) {
                $db->executeStatement($v4 ? "DELETE FROM page WHERE type = 'listing'" : "DELETE FROM managed_page WHERE kind = 'listing'");
            }
            $message = $load();
            self::assertStringContainsString('make demo ARGS="--set starter"', $message);

            try {
                $container->get(SetDemo::class)->load('starter', false);
                self::fail('Manual load succeeded without a Blog listing.');
            } catch (BlogUnavailable $error) {
                self::assertStringContainsString($error->getMessage(), $message);
            }
            self::assertFalse($db->fetchOne('SELECT id FROM media_asset'));
            self::assertFalse($db->fetchOne($v4 ? "SELECT id FROM page WHERE type = 'post'" : "SELECT id FROM blog_post WHERE kind = 'post'"));
        }
    }

    #[DataProvider('models')]
    public function testInterruptedSetupCanBeCompleted(bool $v4): void
    {
        $client = self::createClient(['v4' => $v4], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        $setup = $this->setupCommand();

        if (!$setup instanceof CommandTester) {
            return;
        }
        $db = self::getContainer()->get(Connection::class);

        $events = self::getContainer()->get(EntityManagerInterface::class)->getEventManager();
        $interrupt = new class() {
            private int $images = 0;

            public function prePersist(PrePersistEventArgs $args): void
            {
                if ($args->getObject() instanceof MediaAsset && 2 === ++$this->images) {
                    throw new \RuntimeException('/private/canary', previous: new \RuntimeException('Demo media did not become ready.'));
                }
            }
        };
        $events->addEventListener(Events::prePersist, $interrupt);

        try {
            try {
                self::assertSame(0, $setup->execute(['--starter-blog' => 'native']));
            } finally {
                $events->removeEventListener(Events::prePersist, $interrupt);
            }
            self::assertStringContainsString('Demo media did not become ready. To finish loading starter posts, run make demo ARGS="--set starter --native --overwrite"', $setup->getDisplay());
            self::assertStringNotContainsString('canary', $setup->getDisplay());
            self::assertNotFalse($db->fetchOne('SELECT id FROM media_asset'));
            self::getContainer()->get(ManagerRegistry::class)->resetManager();
            self::assertSame(0, $setup->execute(['--starter-blog' => 'native']));
            self::assertStringNotContainsString('starter posts', $setup->getDisplay());
            self::getContainer()->set(DemoBackup::class, new RecordingDemoBackup());
            $manual = new CommandTester(new Application(self::getContainer()->get(KernelInterface::class))->find('app:fixtures'));
            self::assertSame(0, $manual->execute(['set' => 'starter', '--overwrite' => true, '--force' => true]), $manual->getDisplay());
            $set = DemoSet::read(self::getContainer()->getParameter('kernel.project_dir') . '/../fixtures/demo', 'starter');
            self::assertSame(count($set->contents), $client->request('GET', '/api/pages/de/blog')->toArray()['total']);
        } finally {
            $this->cleanMedia($db);
        }
    }

    /** @param array<array-key,mixed> $options */
    protected static function createKernel(array $options = []): KernelInterface
    {
        return true === ($options['v4'] ?? false) ? new ContentV4Kernel('test', true) : parent::createKernel($options);
    }

    /** A build-out has no starter set (.starter.json): there the setup must offer nothing to load, and the case ends. */
    private function setupCommand(): ?CommandTester
    {
        $container = self::getContainer();
        $root = $container->getParameter('kernel.project_dir') . '/../fixtures/demo';
        $command = new StarterBlogCommand($container->get(SetDemo::class), $container->get(Connection::class), 'dev', true, $root);

        if (is_file($root . '/../../.starter.lock')) {
            self::assertNull($command->prepare(true));

            return null;
        }
        $container->set(StarterBlogCommand::class, $command);

        return new CommandTester($container->get(SeedCommand::class));
    }

    private function cleanMedia(Connection $db): void
    {
        foreach ($db->fetchFirstColumn('SELECT id FROM media_asset') as $id) {
            foreach (['private', 'public'] as $area) {
                new Filesystem()->remove(__DIR__ . '/../../../var/media/' . $area . '/' . $id);
            }
        }
    }
}
