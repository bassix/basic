<?php

declare(strict_types=1);

namespace App\Tests\Unit\Site;

use App\Core\Media\Application\MediaReferences;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\TreeRootStore;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Application\TreeStore;
use App\Core\Shared\Domain\TreePosition;
use App\Core\Shared\Domain\TreeRoot;
use App\Core\Site\Application\NavigationCategoryTargets;
use App\Core\Site\Application\NavigationRoots;
use App\Core\Site\Application\NavigationStore;
use App\Core\Site\Application\ReadNavigation;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Domain\NavigationEntry;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\Attributes\TestWith;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class ReadNavigationTest extends TestCase
{
    private const string ID = '019abaaa-0000-7000-8000-000000000001';

    #[DataProvider('races')]
    public function testAReadCannotAttachTheNewRevisionToStaleContent(bool $structural): void
    {
        $version = 1;
        $reads = 0;
        $store = self::createStub(NavigationStore::class);
        $store->method('revision')->willReturnCallback(static function () use (&$version): int { return $version; });
        $store->method('entries')->willReturnCallback(static function () use (&$version, &$reads, $structural): array {
            ++$reads;
            $version = 2;

            return 1 === $reads && $structural ? [] : [new NavigationEntry(self::ID, ['en' => 1 === $reads ? 'Old' : 'New'], 'page', 'blog')];
        });
        $snapshot = $this->reader($store)->admin();
        self::assertSame(2, $reads);
        self::assertSame(2, $snapshot['revision']);
        self::assertSame(['en' => 'New'], $snapshot['items'][0]['labels']);
    }

    /** @return iterable<string, array{bool}> */
    public static function races(): iterable
    {
        yield 'metadata commit between reads' => [false];

        yield 'structural commit between reads' => [true];
    }

    public function testContinuousCommitsFailClosedAfterThreeAttempts(): void
    {
        $version = 1;
        $store = $this->createMock(NavigationStore::class);
        $store->method('revision')->willReturnCallback(static function () use (&$version): int { return $version; });
        $store->expects(self::exactly(3))->method('entries')->willReturnCallback(static function () use (&$version): array {
            ++$version;

            return [new NavigationEntry(self::ID, ['en' => 'Current'], 'page', 'blog')];
        });
        $this->expectException(Rejected::class);
        $this->reader($store)->publicView();
    }

    public function testAHomeBuiltinResolvesToTheLocalizedRoot(): void
    {
        $store = self::createStub(NavigationStore::class);
        $store->method('revision')->willReturn(1);
        $store->method('entries')->willReturn([new NavigationEntry(self::ID, ['en' => 'Start'], 'page', 'home')]);
        $item = $this->reader($store)->publicView()['items'][0];

        self::assertSame('', $item['path']);
        self::assertNull($item['paths']);
    }

    #[TestWith(['contact'])]
    #[TestWith(['blog'])]
    public function testOffModuleLinksDisappearWithoutChangingStoredNavigation(string $module): void
    {
        $store = self::createStub(NavigationStore::class);
        $store->method('revision')->willReturn(1);
        $store->method('entries')->willReturn([new NavigationEntry(self::ID, ['en' => 'Module link'], 'page', $module)]);
        $states = self::createStub(\App\Core\Shared\Application\ModuleStates::class);
        $states->method('active')->willReturn(false);
        $definitions = \App\Core\Shared\Infrastructure\Config\ModuleManifest::load(__DIR__ . '/../../../config/modules.yaml', __FILE__ . '.absent');
        $reader = $this->reader($store, new \App\Core\Shared\Application\ModuleGate($definitions, $states, new \Psr\Log\NullLogger()));
        self::assertSame([], $reader->publicView()['items']);
        self::assertSame(['type' => 'page', 'value' => $module], $reader->admin()['items'][0]['target']);
    }

    public function testDocumentUsesNativeAddressAndDisappearsAfterWithdrawal(): void
    {
        $store = self::createStub(NavigationStore::class);
        $store->method('revision')->willReturn(1);
        $store->method('entries')->willReturn([new NavigationEntry(self::ID, ['en' => 'Archive'], 'link', 'media:' . self::ID)]);
        $media = self::createStub(MediaReferences::class);
        $media->method('publicDocuments')->willReturn([self::ID => '/media/archive.pdf'], [self::ID => '/media/new.pdf'], []);
        $reader = $this->reader($store, media: $media);
        $item = $reader->publicView()['items'][0];
        self::assertSame('/media/archive.pdf', $item['path']);
        self::assertTrue($item['external']);
        self::assertSame('/media/new.pdf', $reader->publicView()['items'][0]['path']);
        self::assertSame([], $reader->publicView()['items']);
    }

    private function reader(NavigationStore $store, ?\App\Core\Shared\Application\ModuleGate $modules = null, ?MediaReferences $media = null): ReadNavigation
    {
        $tree = self::createStub(TreeStore::class);
        $tree->method('nodes')->willReturn([new TreePosition(self::ID, null, 0, 1, 2)]);
        $categories = self::createStub(NavigationCategoryTargets::class);
        $categories->method('entries')->willReturn([]);

        $roots = self::createStub(TreeRootStore::class);
        $roots->method('find')->willReturn(new TreeRoot(NavigationEntry::TREE, NavigationRoots::CONSUMER, NavigationRoots::PURPOSE, ['en' => 'Main']));

        return new ReadNavigation($store, new Trees($tree), $categories, self::createStub(SiteRepository::class), new NavigationRoots($roots, new Trees($tree)), new \App\Core\Site\Application\PageRoutes(self::createStub(\App\Core\Site\Application\PageStore::class), new NavigationRoots($roots, new Trees($tree)), $store, new Trees($tree), self::createStub(\App\Core\Site\Application\PageContent::class)), modules: $modules, media: $media);
    }
}
