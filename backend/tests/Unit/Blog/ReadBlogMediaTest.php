<?php

declare(strict_types=1);

namespace App\Tests\Unit\Blog;

use App\Core\Blog\Application\BlogBody;
use App\Core\Blog\Application\BlogRepository;
use App\Core\Blog\Application\LanguageStateStore;
use App\Core\Blog\Application\PublicLanguages;
use App\Core\Blog\Application\ReadBlog;
use App\Core\Blog\Application\ReadTaxonomy;
use App\Core\Blog\Application\TaxonomyRepository;
use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\PostTranslation;
use App\Core\Blog\Domain\Term;
use App\Core\Media\Application\MediaReferences;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Application\TreeStore;
use App\Tests\Support\FixedClock;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Uid\Uuid;

#[Group('critical')]
final class ReadBlogMediaTest extends TestCase
{
    public function testPublicListResolvesAllTeasersWithOneBatchCall(): void
    {
        $posts = [];
        $teasers = [];
        $blog = self::createStub(BlogRepository::class);
        $media = $this->createMock(MediaReferences::class);

        for ($i = 0; $i < 10; ++$i) {
            $id = Uuid::v7()->toRfc4122();
            $teaser = Uuid::v7()->toRfc4122();
            $posts[] = new Post($id, [Term::DEFAULT_ID], 'published', new \DateTimeImmutable('2030-01-01'), $teaser);
            $teasers[$teaser] = ['variants' => [['url' => '/media/' . $teaser . '/8.webp', 'width' => 8, 'height' => 8, 'mime' => 'image/webp']], 'alt' => 'Safe'];
        }
        $blog->method('search')->willReturn(['items' => $posts, 'total' => 10]);
        $blog->method('postTranslations')->willReturnCallback(static fn (string $id): array => [new PostTranslation(Uuid::v7()->toRfc4122(), $id, 'en', 'Post', 'post-' . $id, 'Excerpt', 'Body')]);
        $media->expects(self::once())->method('publicImages')->with(array_keys($teasers), 'en')->willReturn($teasers);
        $media->expects(self::never())->method('publicImage');
        $taxonomy = new ReadTaxonomy($blog, self::createStub(TaxonomyRepository::class), new Trees(self::createStub(TreeStore::class)), new FixedClock(), self::createStub(\App\Core\Shared\Application\TreeRootStore::class));
        $page = new ReadBlog($blog, new FixedClock(), self::createStub(BlogBody::class), $media, $taxonomy, new PublicLanguages($blog, self::createStub(LanguageStateStore::class), new FixedClock()))->page('en');
        self::assertSame(array_values($teasers), array_column($page['items'], 'teaserMedia'));
    }
}
