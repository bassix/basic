<?php

declare(strict_types=1);

namespace App\Tests\Integration\Shared;

use App\Core\Shared\Application\TreeRootStore;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Application\TreeStore;
use App\Core\Shared\Domain\TreePosition;
use App\Core\Shared\Domain\TreeRoot;
use App\Core\Shared\Infrastructure\Persistence\DbalAddressHistory;
use App\Core\Site\Application\DetachPageContent;
use App\Core\Site\Application\NavigationRoots;
use App\Core\Site\Application\NavigationStore;
use App\Core\Site\Application\PageContent;
use App\Core\Site\Application\PageRoutes;
use App\Core\Site\Application\PageStore;
use App\Core\Site\Domain\ManagedPage;
use App\Core\Site\Domain\NavigationEntry;
use Doctrine\DBAL\Configuration;
use Doctrine\DBAL\DriverManager;
use Doctrine\DBAL\Logging\Middleware;
use PHPUnit\Framework\TestCase;
use Psr\Log\AbstractLogger;
use Symfony\Component\Uid\Uuid;

final class AddressHistoryTest extends TestCase
{
    public function testUnrelatedContentSaveDoesNoHistorySqlAndUnchangedBatchesOnlyReadOnce(): void
    {
        $logger = new class() extends AbstractLogger {
            /** @var list<string> */
            public array $statements = [];

            /** @return list<string> */
            public function recorded(): array
            {
                return $this->statements;
            }
            public function log($level, string|\Stringable $message, array $context = []): void
            {
                if (is_string($context['sql'] ?? null)) {
                    $this->statements[] = $context['sql'];
                }
            }
        };
        $config = new Configuration();
        $config->setMiddlewares([new Middleware($logger)]);
        $db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true], $config);
        $db->executeStatement('CREATE TABLE public_address (id VARCHAR(64) PRIMARY KEY, scope VARCHAR(8), locale VARCHAR(2), path TEXT, owner VARCHAR(36), content_id VARCHAR(36))');
        $history = new DbalAddressHistory($db);
        $pages = self::createStub(PageStore::class);
        $site = [];
        $records = $entries = $nodes = [];

        foreach (range(1, 100) as $i) {
            $id = Uuid::v7()->toRfc4122();
            $content = Uuid::v7()->toRfc4122();
            $owner = Uuid::v7()->toRfc4122();
            $entries[] = new NavigationEntry($owner, ['en' => 'Page'], 'managed', $id);
            $nodes[] = new TreePosition($owner, null, $i);
            $site[] = new ManagedPage($id, $owner, 'page', ['en' => 'Page'], ['en' => ['slug' => 'page-' . $i, 'automatic' => true]], $content);
            $records[] = ['locale' => 'en', 'path' => 'page-' . $i, 'owner' => $id, 'contentId' => $content];
        }
        $pages->method('all')->willReturn($site);
        $treeStore = self::createStub(TreeStore::class);
        $treeStore->method('nodes')->willReturn($nodes);
        $trees = new Trees($treeStore);
        $rootStore = self::createStub(TreeRootStore::class);
        $rootStore->method('roots')->willReturn([new TreeRoot('nav:main', 'site.navigation', 'navigation', ['en' => 'Main'])]);
        $nav = self::createStub(NavigationStore::class);
        $nav->method('entries')->willReturn($entries);
        $content = self::createStub(PageContent::class);
        $content->method('available')->willReturn(['en']);
        $routes = new PageRoutes($pages, new NavigationRoots($rootStore, $trees), $nav, $trees, $content, history: $history);
        self::assertCount(100, $routes->paths(true), 'The fixture really has 100 public paths.');
        $lifecycle = new DetachPageContent($pages, static fn (): PageRoutes => $routes);
        $db->beginTransaction();
        $logger->statements = [];
        $lifecycle->fence();
        $lifecycle->remember(Uuid::v7()->toRfc4122());
        self::assertSame([], $logger->recorded(), 'Fencing and saving unrelated content causes zero history SQL on a 100-public-page site.');
        $history->remember('page', $records);
        $logger->statements = [];
        $history->remember('page', $records);
        $recorded = $logger->recorded();
        self::assertCount(1, $recorded, 'One batched SELECT, no INSERT or UPDATE for 100 unchanged addresses.');
        self::assertStringStartsWith('SELECT ', $recorded[0]);
        $db->rollBack();
        $db->close();
    }
}
