<?php

declare(strict_types=1);

namespace App\Tests\Integration\Blog;

use App\Core\Blog\Application\BlogBody;
use App\Core\Blog\Application\PublicationMediaReadiness;
use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\PostTranslation;
use App\Core\Media\Application\MediaReferences;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Uid\Uuid;

#[Group('critical')]
final class PublicationMediaReadinessTest extends KernelTestCase
{
    public function testAnUnreleasedDarkReferenceBlocksPublicationEvenWhenLightIsAvailable(): void
    {
        $light = Uuid::v7()->toRfc4122();
        $dark = Uuid::v7()->toRfc4122();
        $source = "```bx-image\n" . json_encode(['id' => $light, 'darkId' => $dark], \JSON_THROW_ON_ERROR) . "\n```";
        $media = $this->createMock(MediaReferences::class);
        $media->expects(self::once())->method('publicImages')->with([$light, $dark], 'en')->willReturn([
            $light => ['variants' => [], 'alt' => 'Light'],
        ]);
        $post = $this->post();

        try {
            $this->readiness($media)->assertReady($post, [$this->translation($post, 'en', $source)]);
            self::fail('An unavailable dark reference must block publication.');
        } catch (Rejected $error) {
            self::assertSame([['field' => 'bodyMarkdown.en.' . $dark, 'code' => 'invalid']], $error->violations);
        }
    }

    public function testOnlyActualImageAndGalleryBlocksAreCheckedInEachStoredLocale(): void
    {
        $id = Uuid::v7()->toRfc4122();
        $ignored = Uuid::v7()->toRfc4122();
        $image = "```bx-image\n" . json_encode(['id' => strtoupper($id)], \JSON_THROW_ON_ERROR) . "\n```\n";
        $escaped = str_replace($id, '\\u0030' . substr($id, 1), $this->image($id));
        $ordinary = "````text\n" . $this->image($ignored) . "\n````\n\nPlain " . $ignored . "\n\n```bx-image\n" . json_encode(['id' => $ignored, 'unknown' => true], \JSON_THROW_ON_ERROR) . "\n```\n";
        $media = $this->createMock(MediaReferences::class);
        $media->expects(self::never())->method('publicImage');
        $media->expects(self::exactly(2))->method('publicImages')->willReturnCallback(static function (array $ids, string $locale) use ($id): array {
            self::assertSame([$id], $ids);
            self::assertContains($locale, ['en', 'de']);

            return [];
        });
        $post = $this->post();
        $translations = [$this->translation($post, 'en', $image . "\n" . $escaped . "\n" . $ordinary), $this->translation($post, 'de', "```bx-gallery\n" . json_encode(['items' => [['id' => $id], ['id' => $id]]], \JSON_THROW_ON_ERROR) . "\n```")];

        try {
            $this->readiness($media)->assertReady($post, $translations);
            self::fail('Unavailable parsed media must reject publication.');
        } catch (Rejected $error) {
            self::assertSame(Rejection::Validation, $error->reason);
            self::assertSame([['field' => 'bodyMarkdown.en.' . $id, 'code' => 'invalid'], ['field' => 'bodyMarkdown.de.' . $id, 'code' => 'invalid']], $error->violations);
        }
    }

    public function testDraftNeverResolvesMediaAndReleasedProjectionIsTheOnlyAvailabilityAuthority(): void
    {
        $id = Uuid::v7()->toRfc4122();
        $draft = new Post(Uuid::v7()->toRfc4122(), [], teaserMediaId: $id);
        $unavailable = $this->createMock(MediaReferences::class);
        $unavailable->expects(self::never())->method('publicImages');
        $unavailable->expects(self::never())->method('publicImage');
        $this->readiness($unavailable)->assertReady($draft, [$this->translation($draft, 'en', $this->image($id))]);

        $public = ['variants' => [['url' => '/media/public.webp', 'width' => 1, 'height' => 1, 'mime' => 'image/webp']], 'alt' => ''];
        $available = $this->createMock(MediaReferences::class);
        $available->expects(self::once())->method('publicImages')->with([$id], 'pl')->willReturn([$id => $public]);
        $available->expects(self::once())->method('publicImage')->with($id, 'pl')->willReturn($public);
        $post = new Post($draft->id, [], 'published', new \DateTimeImmutable('2099-01-01'), $id);
        $this->readiness($available)->assertReady($post, [$this->translation($post, 'pl', $this->image($id))]);
    }

    public function testFailureListIsBoundedAndReferencesBeyondTheFirstBatchStillBlock(): void
    {
        $post = $this->post();
        $ids = [];
        $source = '';

        for ($i = 0; $i < 251; ++$i) {
            $ids[] = $id = Uuid::v7()->toRfc4122();
            $source .= $this->image($id) . "\n\n";
        }
        $none = $this->createMock(MediaReferences::class);
        $none->expects(self::once())->method('publicImages')->willReturn([]);

        try {
            $this->readiness($none)->assertReady($post, [$this->translation($post, 'en', $source)]);
            self::fail('Unavailable media cannot be truncated into acceptance.');
        } catch (Rejected $error) {
            self::assertCount(50, $error->violations);
        }
        $last = $ids[250];
        $media = $this->createMock(MediaReferences::class);
        $media->expects(self::exactly(2))->method('publicImages')->willReturnCallback(static function (array $batch) use ($last): array {
            self::assertLessThanOrEqual(200, \count($batch));
            $result = [];

            foreach ($batch as $id) {
                if ($id !== $last) {
                    $result[$id] = ['variants' => [], 'alt' => ''];
                }
            }

            return $result;
        });

        try {
            $this->readiness($media)->assertReady($post, [$this->translation($post, 'en', $source)]);
            self::fail('The last unresolved reference must be checked.');
        } catch (Rejected $error) {
            self::assertSame([['field' => 'bodyMarkdown.en.' . $last, 'code' => 'invalid']], $error->violations);
        }
    }

    private function readiness(MediaReferences $media): PublicationMediaReadiness
    {
        return new PublicationMediaReadiness(self::getContainer()->get(BlogBody::class), $media);
    }

    private function post(): Post
    {
        return new Post(Uuid::v7()->toRfc4122(), [], 'published', new \DateTimeImmutable('2099-01-01'));
    }

    private function translation(Post $post, string $locale, string $body): PostTranslation
    {
        return new PostTranslation(Uuid::v7()->toRfc4122(), $post->id, $locale, 'Post', 'post', '', $body);
    }

    private function image(string $id): string
    {
        return "```bx-image\n" . json_encode(['id' => $id], \JSON_THROW_ON_ERROR) . "\n```\n";
    }
}
