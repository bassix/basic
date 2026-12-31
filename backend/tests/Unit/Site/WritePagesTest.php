<?php

declare(strict_types=1);

namespace App\Tests\Unit\Site;

use App\Core\Shared\Application\DocumentWrites;
use App\Core\Shared\Application\TreeRootStore;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Application\TreeStore;
use App\Core\Shared\Domain\TreeRoot;
use App\Core\Site\Application\NavigationRoots;
use App\Core\Site\Application\NavigationStore;
use App\Core\Site\Application\PageContent;
use App\Core\Site\Application\PagePlacements;
use App\Core\Site\Application\PageRoutes;
use App\Core\Site\Application\PageStore;
use App\Core\Site\Application\StructureEntries;
use App\Core\Site\Application\WritePages;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;

#[Group('critical')]
final class WritePagesTest extends TestCase
{
    public function testTheMediaLockEnclosesTheTreeTransactionForNestedBlockWritesAndCopies(): void
    {
        $pages = self::createStub(PageStore::class);
        $pages->method('run')->willReturnCallback(static fn (callable $work): mixed => $work());
        $entries = self::createStub(NavigationStore::class);
        $catalog = self::createStub(TreeRootStore::class);
        $catalog->method('find')->willReturn(new TreeRoot('nav:main', NavigationRoots::CONSUMER, NavigationRoots::PURPOSE, ['en' => 'Main']));
        $authorization = self::createStub(AuthorizationCheckerInterface::class);
        $authorization->method('isGranted')->willReturn(true);
        $documents = new class() implements DocumentWrites {
            public bool $lockedWithStorageChecks = false;

            public function run(callable $write, bool $files = true): mixed
            {
                $this->lockedWithStorageChecks = $files;

                try {
                    return $write();
                } finally {
                    $this->lockedWithStorageChecks = false;
                }
            }
        };
        $store = self::createStub(TreeStore::class);
        $store->method('run')->willReturnCallback(static function () use ($documents): string {
            self::assertTrue($documents->lockedWithStorageChecks);

            return 'saved';
        });
        $trees = new Trees($store);
        $roots = new NavigationRoots($catalog, $trees);
        $content = self::createStub(PageContent::class);
        $routes = new PageRoutes($pages, $roots, $entries, $trees, $content);
        $writer = new WritePages($pages, $routes, $entries, $roots, $trees, $content, $authorization, new PagePlacements($pages, $entries, $roots, $routes), self::createStub(StructureEntries::class), $documents);

        foreach ([['kind' => 'page', 'content' => []], ['kind' => 'page', 'page' => ['contentMode' => 'copy']], ['kind' => 'listing', 'page' => ['contentMode' => 'copy']]] as $body) {
            self::assertSame('saved', $writer->save(null, $body + ['revision' => 0, 'routesRevision' => $routes->revision()], 'nav:main'));
            self::assertFalse($documents->lockedWithStorageChecks);
        }
    }
}
