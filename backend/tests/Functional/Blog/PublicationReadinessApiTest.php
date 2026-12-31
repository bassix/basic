<?php

declare(strict_types=1);

namespace App\Tests\Functional\Blog;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use ApiPlatform\Symfony\Bundle\Test\Client;
use App\Core\Blog\Domain\Term;
use App\Core\Blog\Infrastructure\Persistence\DefaultCategorySeeder;
use App\Core\Identity\Domain\Profile;
use App\Core\Media\Domain\MediaAsset;
use App\Tests\Support\BlogPermissions;
use App\Tests\Support\StaffAccounts;
use App\Tests\Support\TableSnapshot;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\Uid\Uuid;
use Symfony\Contracts\HttpClient\ResponseInterface;

#[Group('critical')]
final class PublicationReadinessApiTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testDraftSaveWorksButPublishAndScheduleRejectEveryActualTranslationAtomically(): void
    {
        $editor = $this->editor();
        $missing = Uuid::v7()->toRfc4122();
        $processing = $this->asset(false);
        $failed = $this->asset(true);
        $body = $this->body($missing, $processing, $failed);
        $created = $this->send($editor, 'POST', '/api/admin/blog/posts', $body);
        self::assertSame(201, $created->getStatusCode());
        $id = $created->toArray()['id'];
        $snapshot = $this->snapshot();
        $expected = [
            ['field' => 'teaserMediaId.' . $missing, 'code' => 'invalid'],
            ['field' => 'bodyMarkdown.en.' . $processing, 'code' => 'invalid'],
            ['field' => 'bodyMarkdown.de.' . $failed, 'code' => 'invalid'],
        ];
        $publish = $this->send($editor, 'POST', '/api/admin/blog/posts/' . $id . '/publish');
        self::assertSame(422, $publish->getStatusCode());
        self::assertEqualsCanonicalizing($expected, $publish->toArray(false)['violations']);
        self::assertStringContainsString('no-store', $publish->getHeaders(false)['cache-control'][0]);
        self::assertStringNotContainsString('PRIVATE-', $publish->getContent(false));
        self::assertSame($snapshot, $this->snapshot());

        foreach (['2000-01-01T00:00:00Z', '2099-01-01T00:00:00Z'] as $at) {
            $change = [...$body, 'version' => 1, 'status' => 'published', 'publishedAt' => $at, 'categoryIds' => []];
            $change['translations'][0]['title'] = 'Unsaved replacement';
            $response = $this->send($editor, 'PUT', '/api/admin/blog/posts/' . $id, $change);
            self::assertSame(422, $response->getStatusCode());
            self::assertSame($expected, $response->toArray(false)['violations']);
            self::assertSame($snapshot, $this->snapshot());
        }
        $corrected = [...$body, 'version' => 1, 'teaserMediaId' => null];
        $corrected['translations'] = [['locale' => 'en', 'title' => 'Corrected', 'slug' => 'readiness', 'excerpt' => '', 'bodyMarkdown' => 'Replaced unavailable images.']];
        self::assertSame(200, $this->send($editor, 'PUT', '/api/admin/blog/posts/' . $id, $corrected)->getStatusCode());
        self::assertSame(200, $this->send($editor, 'POST', '/api/admin/blog/posts/' . $id . '/publish')->getStatusCode());
        self::assertSame(200, $editor->request('GET', '/api/blog/posts/en/readiness')->getStatusCode());
    }

    public function testLiveContentSaveChecksReadinessEvenWithoutPublicationPermissionOrStatusChange(): void
    {
        $editor = $this->editor();
        $body = ['categoryIds' => [Term::DEFAULT_ID], 'status' => 'published', 'publishedAt' => '2000-01-01T00:00:00Z', 'translations' => [['locale' => 'en', 'title' => 'Live', 'slug' => 'live', 'excerpt' => '', 'bodyMarkdown' => 'Original public text.']]];
        $id = $this->send($editor, 'POST', '/api/admin/blog/posts', $body)->toArray()['id'];
        $snapshot = $this->snapshot();
        self::getContainer()->get(BlogPermissions::class)->publish = false;
        $missing = Uuid::v7()->toRfc4122();
        $change = [...$body, 'version' => 1, 'categoryIds' => []];
        $change['translations'][0]['bodyMarkdown'] = $this->image($missing);
        $response = $this->send($editor, 'PUT', '/api/admin/blog/posts/' . $id, $change);
        self::assertSame(422, $response->getStatusCode());
        self::assertSame([['field' => 'bodyMarkdown.en.' . $missing, 'code' => 'invalid']], $response->toArray(false)['violations']);
        self::assertSame($snapshot, $this->snapshot());
        self::assertStringContainsString('Original public text.', $editor->request('GET', '/api/blog/posts/en/live')->toArray()['bodyHtml']);
        self::assertSame(409, $this->send($editor, 'PUT', '/api/admin/blog/posts/' . $id, [...$change, 'version' => 9])->getStatusCode());
        self::assertSame(403, $this->send($editor, 'POST', '/api/admin/blog/posts/' . $id . '/publish')->getStatusCode());
        self::assertSame(403, $this->send($editor, 'PUT', '/api/admin/blog/posts/' . $id, [...$change, 'publishedAt' => '2099-01-01T00:00:00Z'])->getStatusCode());
        self::assertSame($snapshot, $this->snapshot());
        self::getContainer()->get(BlogPermissions::class)->publish = true;
        self::assertSame(200, $this->send($editor, 'POST', '/api/admin/blog/posts/' . $id . '/withdraw')->getStatusCode());
        self::assertSame(200, $this->send($editor, 'PUT', '/api/admin/blog/posts/' . $id, [...$change, 'version' => 2, 'status' => 'draft'])->getStatusCode());
    }

    public function testRejectedNewPublicationStoresNothingAndUnauthorizedCallLeaksNoReferences(): void
    {
        $editor = $this->editor();
        $body = [...$this->body(Uuid::v7()->toRfc4122(), Uuid::v7()->toRfc4122(), Uuid::v7()->toRfc4122()), 'status' => 'published', 'publishedAt' => '2099-01-01T00:00:00Z'];
        $snapshot = $this->snapshot();
        self::assertSame(422, $this->send($editor, 'POST', '/api/admin/blog/posts', $body)->getStatusCode());
        self::assertSame($snapshot, $this->snapshot());
        self::getContainer()->get(BlogPermissions::class)->publish = false;
        $denied = $this->send($editor, 'POST', '/api/admin/blog/posts', $body);
        self::assertSame(403, $denied->getStatusCode());
        self::assertArrayNotHasKey('violations', $denied->toArray(false));
        self::assertSame($snapshot, $this->snapshot());
        self::getContainer()->get(BlogPermissions::class)->publish = true;
    }

    private function asset(bool $failed): string
    {
        $asset = new MediaAsset(Uuid::v7()->toRfc4122(), str_repeat('a', 64));
        $asset->filename = 'PRIVATE-NAME.png';

        if ($failed) {
            $asset->markFailed('conversion_failed');
        }
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->persist($asset);
        $em->flush();

        return $asset->id;
    }

    /** @return array<string, mixed> */
    private function body(string $teaser, string $image, string $gallery): array
    {
        return ['categoryIds' => [Term::DEFAULT_ID], 'status' => 'draft', 'teaserMediaId' => $teaser, 'translations' => [
            ['locale' => 'en', 'title' => 'Readiness', 'slug' => 'readiness', 'excerpt' => '', 'bodyMarkdown' => $this->image($image)],
            ['locale' => 'de', 'title' => 'Bereitschaft', 'slug' => 'bereitschaft', 'excerpt' => '', 'bodyMarkdown' => "```bx-gallery\n" . json_encode(['items' => [['id' => $gallery]]], \JSON_THROW_ON_ERROR) . "\n```"],
        ]];
    }

    private function image(string $id): string
    {
        return "```bx-image\n" . json_encode(['id' => $id], \JSON_THROW_ON_ERROR) . "\n```";
    }

    private function editor(): Client
    {
        self::getContainer()->get(DefaultCategorySeeder::class)->seed();
        self::getContainer()->get(\App\Core\Site\Infrastructure\Persistence\NavigationSeeder::class)->seed();
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        self::signInAs($client, self::staff('readiness@example.invalid', profiles: [Profile::Editorial]));

        return $client;
    }

    /** @param array<string, mixed> $body */
    private function send(Client $client, string $method, string $path, array $body = []): ResponseInterface
    {
        return $client->request($method, $path, ['headers' => ['Origin' => 'http://localhost', 'Content-Type' => 'application/json'], 'body' => json_encode((object) $body, \JSON_THROW_ON_ERROR)]);
    }

    /** @return array<string, list<array<string, mixed>>> */
    private function snapshot(): array
    {
        $snapshot = [];

        foreach (['blog_post', 'blog_post_translation', 'blog_post_category', 'blog_post_tag'] as $table) {
            $snapshot[$table] = TableSnapshot::table(self::db(), $table);
        }

        return $snapshot;
    }
}
