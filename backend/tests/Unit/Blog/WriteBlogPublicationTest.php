<?php

declare(strict_types=1);

namespace App\Tests\Unit\Blog;

use App\Core\Blog\Application\BlogBody;
use App\Core\Blog\Application\BlogRepository;
use App\Core\Blog\Application\ChangeLanguageState;
use App\Core\Blog\Application\CreateTags;
use App\Core\Blog\Application\CurrentActor;
use App\Core\Blog\Application\LanguageSnapshots;
use App\Core\Blog\Application\LanguageStateStore;
use App\Core\Blog\Application\PublicationImages;
use App\Core\Blog\Application\PublicationMediaReadiness;
use App\Core\Blog\Application\ReleasePublicationMedia;
use App\Core\Blog\Application\TaxonomyRepository;
use App\Core\Blog\Application\TaxonomySlugs;
use App\Core\Blog\Application\WriteBlog;
use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\PostTranslation;
use App\Core\Content\Application\Blocks\BlockCatalog;
use App\Core\Content\Application\Blocks\BlockStore;
use App\Core\Content\Application\Blocks\BlockValidator;
use App\Core\Content\Application\Blocks\PublicBlocks;
use App\Core\Media\Application\MediaPublication;
use App\Core\Media\Application\MediaReferences;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Transaction;
use App\Tests\Support\FixedClock;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Lock\LockFactory;
use Symfony\Component\Lock\Store\FlockStore;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Uid\Uuid;

#[Group('critical')]
final class WriteBlogPublicationTest extends TestCase
{
    public function testPublishAndLiveEditHoldTheMediaLockUntilCommitAndRevokeWinsTheNextWrite(): void
    {
        $storage = realpath(sys_get_temp_dir()) . '/blog-readiness-' . bin2hex(random_bytes(8));
        new Filesystem()->mkdir($storage);

        try {
            $contender = new LockFactory(new FlockStore($storage))->createLock('media-write', 900);
            $lock = new MediaWriteLock($storage);
            $pageGuard = new class() {
                public bool $active = false;
            };
            $pages = $this->createMock(\App\Core\Site\Application\PageContentLifecycle::class);
            $pages->expects(self::exactly(4))->method('run')->willReturnCallback(static function (callable $work) use ($pageGuard, $contender): mixed {
                self::assertTrue($contender->acquire(), 'The route guard precedes the Media lock.');
                $contender->release();
                $pageGuard->active = true;

                try {
                    return $work();
                } finally {
                    $pageGuard->active = false;
                }
            });
            $release = new class() {
                public bool $active = true;
            };
            $id = Uuid::v7()->toRfc4122();
            $mediaId = Uuid::v7()->toRfc4122();
            $post = new Post($id, [], teaserMediaId: $mediaId);
            $rows = [new PostTranslation(Uuid::v7()->toRfc4122(), $id, 'en', 'Post', 'post', '', 'Body')];
            $blog = $this->createMock(BlogRepository::class);
            // Capture the committed value, including the version, for the next operation.
            $blog->method('post')->willReturnCallback(static function () use (&$post): Post { return $post; });
            $blog->method('postTranslations')->willReturn($rows);
            $blog->method('slugUsed')->willReturn(false);
            $blog->expects(self::exactly(2))->method('savePost')->willReturnCallback(static function (Post $replacement) use (&$post, $contender, $pageGuard): void {
                self::assertFalse($contender->acquire(), 'Revoke cannot interleave between readiness and persistence.');
                self::assertTrue($pageGuard->active, 'Route changes cannot race a newly published/live content replacement.');
                $post = $replacement;
            });
            $transaction = $this->createMock(Transaction::class);
            $transaction->expects(self::exactly(4))->method('runWriting')->willReturnCallback(static fn (callable $work): mixed => $work());
            $authorization = self::createStub(AuthorizationCheckerInterface::class);
            $authorization->method('isGranted')->willReturn(true);
            $body = self::createStub(BlogBody::class);
            $body->method('imageIds')->willReturn([]);
            $media = $this->createMock(MediaReferences::class);
            $media->expects(self::exactly(4))->method('publicImage')->willReturnCallback(static function () use ($release, $contender): ?array {
                self::assertFalse($contender->acquire(), 'Readiness must run inside the shared MediaWriteLock.');

                return $release->active ? ['variants' => [], 'alt' => ''] : null;
            });
            $taxonomy = self::createStub(TaxonomyRepository::class);
            $actor = self::createStub(CurrentActor::class);
            $publication = self::createStub(MediaPublication::class);
            $publication->method('inspectMany')->willReturnCallback(static fn (array $ids): array => array_fill_keys($ids, ['version' => 1, 'state' => 'released', 'asset' => null]));
            $blockStore = self::createStub(BlockStore::class);
            $images = new PublicationImages($body, new PublicBlocks(new BlockCatalog([]), $blockStore, $body, $media, new FixedClock()), $blockStore, $publication);
            $releaseMedia = new ReleasePublicationMedia($publication, $authorization, $actor);
            $write = new WriteBlog($blog, $transaction, $lock, new FixedClock(), $authorization, new PublicationMediaReadiness($body, $media), $pages, new CreateTags($taxonomy, new TaxonomySlugs($taxonomy, $blog), $blog), new BlockValidator(new BlockCatalog([]), $blocks = self::createStub(BlockStore::class), $media), $blocks, $states = self::createStub(LanguageStateStore::class), $snapshots = new LanguageSnapshots($states, $blocks, new FixedClock(), self::createStub(CurrentActor::class)), new ChangeLanguageState($blog, $states, $snapshots, $transaction, $lock, $pages, new FixedClock(), $authorization, new PublicationMediaReadiness($body, $media), self::createStub(CurrentActor::class), self::createStub(\Psr\Log\LoggerInterface::class), $releaseMedia, $images, self::createStub(\App\Core\Shared\Application\PermissionRoles::class)), $releaseMedia, $images);
            $write->publish($id, true);
            self::assertSame(2, $post->version);
            $change = ['version' => 2, 'status' => 'published', 'publishedAt' => '2031-03-04T10:00:00Z', 'teaserMediaId' => $mediaId, 'translations' => [['locale' => 'en', 'title' => 'Edit', 'slug' => 'post', 'excerpt' => '', 'bodyMarkdown' => 'Updated']]];
            $write->save($id, $change);
            self::assertSame(3, $post->version);
            self::assertTrue($contender->acquire());
            $contender->release();
            $lock->run(static function () use ($release): void { $release->active = false; });

            foreach ([static fn (): string => $write->save($id, [...$change, 'version' => 3]), static fn (): array => $write->publish($id, true)] as $attempt) {
                try {
                    $attempt();
                    self::fail('Revocation must reject later Blog writes without restoring a grant.');
                } catch (Rejected $error) {
                    self::assertSame([['field' => 'teaserMediaId.' . $mediaId, 'code' => 'invalid']], $error->violations);
                    self::assertSame(3, $post->version);
                    self::assertFalse($release->active);
                }
            }
        } finally {
            new Filesystem()->remove($storage);
        }
    }
}
