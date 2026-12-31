<?php

declare(strict_types=1);

namespace App\Tests\Unit\Content;

use App\Core\Blog\Application\BlogBody;
use App\Core\Blog\Application\BlogRepository;
use App\Core\Blog\Application\LanguageStateStore;
use App\Core\Blog\Infrastructure\CurrentBlogImages;
use App\Core\Content\Application\Blocks\BlockCatalog;
use App\Core\Content\Application\Blocks\BlockStore;
use App\Core\Content\Application\Blocks\ImageBlock;
use App\Core\Content\Application\Blocks\PublicBlocks;
use App\Core\Content\Application\ContentModel;
use App\Core\Content\Infrastructure\Persistence\PublishedPageImages;
use App\Core\Media\Application\MediaReferences;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Infrastructure\Config\ModuleManifest;
use App\Core\Site\Application\ShareImages;
use App\Core\Site\Application\ShareImageSetting;
use Doctrine\DBAL\DriverManager;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Psr\Log\NullLogger;

#[Group('content-v4')]
#[Group('critical')]
final class PublishedPageImagesTest extends TestCase
{
    public function testShareFallbackAndBlockVisibilityNeverGrantFromDisabledPostsOrHiddenImages(): void
    {
        $db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);

        foreach ([
            'page(id,type,version,visible_from,visible_until,published_at,trashed,access)',
            'page_language_state(page_id,locale,state,published_at,published_snapshot_id)',
            'page_snapshot(id,page_id,locale,kind,fields,digest)',
            'page_path(page_id,locale,current)',
            'page_public_content(page_id,locale,content_id)',
            'content(id,trashed,access)',
            'content_language_state(content_id,locale,state,published_snapshot_id)',
            'content_snapshot(id,content_id,locale,kind,blocks,digest)',
            'media_asset(id,asset_key,released_profile,trashed)',
        ] as $table) {
            $db->executeStatement('CREATE TABLE ' . $table);
        }
        $db->executeStatement("INSERT INTO media_asset VALUES ('cover','social','profile',0)");
        $db->executeStatement("INSERT INTO page VALUES ('p','post',1,NULL,NULL,'2025-01-01',0,'everyone')");
        $db->executeStatement("INSERT INTO page_language_state VALUES ('p','en','published','2025-01-01','s')");
        $db->executeStatement("INSERT INTO page_path VALUES ('p','en',1)");
        $fields = ['title' => 'Page', 'excerpt' => '', 'seoTitle' => '', 'metaDescription' => '', 'noindex' => false, 'nofollow' => false];
        $db->executeStatement("INSERT INTO page_snapshot VALUES ('s','p','en','published',?,'page')", [json_encode($fields, JSON_THROW_ON_ERROR)]);
        $db->executeStatement("INSERT INTO page_public_content VALUES ('p','en','c')");
        $db->executeStatement("INSERT INTO content VALUES ('c',0,'everyone')");
        $db->executeStatement("INSERT INTO content_language_state VALUES ('c','en','published','b')");
        $block = ['id' => 'one', 'type' => 'image', 'version' => 2, 'shared' => ['media' => 'light', 'darkMedia' => 'dark'], 'translations' => []];
        $blocks = [$block + ['omittedIn' => ['en']], $block + ['omittedIn' => [], 'visibleFrom' => '2027-01-01T00:00:00Z']];
        $db->executeStatement("INSERT INTO content_snapshot VALUES ('b','c','en','published',?,'blocks')", [json_encode($blocks, JSON_THROW_ON_ERROR)]);
        $active = true;
        $states = self::createStub(ModuleStates::class);
        $states->method('active')->willReturnCallback(static function () use (&$active): bool {return $active; });
        $gate = new ModuleGate(ModuleManifest::load(__DIR__ . '/../../../config/modules.yaml', __FILE__ . '.absent'), $states, new NullLogger());
        $setting = self::createStub(ShareImageSetting::class);
        $setting->method('key')->willReturn('social');
        $images = self::createStub(ShareImages::class);
        $images->method('usable')->willReturn(true);
        $body = self::createStub(BlogBody::class);
        $projection = new PublicBlocks(new BlockCatalog([new ImageBlock('v4')]), self::createStub(BlockStore::class), $body, self::createStub(MediaReferences::class), self::createStub(Clock::class));
        $legacy = new CurrentBlogImages(
            self::createStub(EntityManagerInterface::class),
            $body,
            $projection,
            self::createStub(BlogRepository::class),
            self::createStub(LanguageStateStore::class),
            $gate
        );
        $provider = static fn (string $model): PublishedPageImages => new PublishedPageImages(
            $legacy,
            new ContentModel($model),
            $db,
            new SiteLanguages(['en']),
            $gate,
            $setting,
            $images,
            $projection
        );
        $uses = $provider('v4');
        $now = new \DateTimeImmutable('2026-01-01T00:00:00Z');
        $revision = $uses->revision();
        $before = $uses->at($now);
        self::assertSame(['cover' => 'current', 'light' => 'scheduled', 'dark' => 'scheduled'], array_column($before, 'state', 'assetId'));
        self::assertCount(3, $before);
        $active = false;
        self::assertSame([], $uses->at($now));
        self::assertNotSame(hash('sha256', ''), $provider('v3')->revision());
        self::assertSame('cover', $db->fetchOne('SELECT id FROM media_asset'));
        $active = true;
        self::assertSame($revision, $uses->revision());
        self::assertSame($before, $uses->at($now));
        $db->executeStatement("UPDATE content_language_state SET state = 'draft'");
        self::assertSame(['cover'], array_column($uses->at($now), 'assetId'));
        $db->executeStatement('UPDATE media_asset SET released_profile = NULL');
        self::assertSame([], $uses->at($now));
        $db->executeStatement("UPDATE media_asset SET released_profile = 'profile'");
        self::assertSame(['cover'], array_column($provider('v4')->at($now), 'assetId'));
        $db->executeStatement('UPDATE page_path SET current = 0');
        self::assertSame([], $provider('v4')->at($now));
    }
}
