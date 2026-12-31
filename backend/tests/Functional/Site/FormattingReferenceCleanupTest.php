<?php

declare(strict_types=1);

namespace App\Tests\Functional\Site;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Blog\Application\BlogRepository;
use App\Core\Blog\Application\LanguageStateStore;
use App\Core\Blog\Domain\LanguageState;
use App\Core\Blog\Domain\LanguageStatus;
use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\PostTranslation;
use App\Core\Fixtures\FormattingReferenceCleanup;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Domain\FixtureLoad;
use App\Core\Site\Application\NavigationStore;
use App\Core\Site\Application\PageStore;
use App\Core\Site\Domain\ManagedPage;
use App\Core\Site\Domain\NavigationEntry;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\StaffAccounts;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\LoggerInterface;
use Symfony\Component\Uid\Uuid;

#[Group('critical')]
final class FormattingReferenceCleanupTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    /** @return iterable<string, array{int}> */
    public static function installations(): iterable
    {
        yield 'fresh starter' => [0];

        yield 'original draft' => [1];

        yield 'published without route' => [2];

        yield 'routed published reference' => [3];
    }

    #[DataProvider('installations')]
    public function testRemovesOnlyTheUntouchedReferenceAndNeverCreatesProjectContent(int $version): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json', 'Origin' => 'http://localhost']]);
        self::getContainer()->get(SettingsSeeder::class)->seed();

        if ($version > 0) {
            $this->originalSeed($version);
        }
        $cleanup = self::getContainer()->get(FormattingReferenceCleanup::class);
        $cleanup->seed();
        $cleanup->seed();
        self::assertNull(self::getContainer()->get(BlogRepository::class)->post(FormattingReferenceCleanup::ID));
        self::assertNull(self::getContainer()->get(PageStore::class)->get($this->id('starter-page')));
        self::assertSame([], self::getContainer()->get(Trees::class)->nodes('nav:footer'));
        self::assertSame([], self::getContainer()->get(NavigationStore::class)->entries('nav:footer'));
        self::assertNotNull(self::getContainer()->get(EntityManagerInterface::class)->find(FixtureLoad::class, FormattingReferenceCleanup::CLEANUP_RECEIPT));

        /** @var array<string, array{slug: string}> $references */
        $references = json_decode((string) file_get_contents(__DIR__ . '/../../../../content/formatting.json'), true, 32, \JSON_THROW_ON_ERROR);

        foreach ($references as $locale => $reference) {
            self::assertSame(404, $client->request('GET', '/api/pages/' . $locale . '/' . $reference['slug'])->getStatusCode());
        }
        self::signInAs($client, self::staff('formatting-cleanup@example.org'));
        self::assertNotContains(FormattingReferenceCleanup::ID, array_column($client->request('GET', '/api/admin/content')->toArray()['items'], 'id'));
        self::assertSame(404, $client->request('GET', '/api/admin/content/' . FormattingReferenceCleanup::ID)->getStatusCode());
        self::assertSame(404, $client->request('DELETE', '/api/admin/blog/posts/' . FormattingReferenceCleanup::ID, ['headers' => ['Content-Type' => 'application/json']])->getStatusCode());
    }

    /** @return iterable<string, array{string}> */
    public static function edits(): iterable
    {
        foreach (['title', 'body', 'slug', 'post', 'language', 'route', 'navigation', 'membership', 'shared-entry', 'missing-receipt', 'deleted'] as $edit) {
            yield $edit => [$edit];
        }
    }

    #[DataProvider('edits')]
    public function testPreservesEditsAndDeletionAndLogsAnEditedPageOnce(string $edit): void
    {
        self::bootKernel();
        $this->originalSeed(3);
        $blog = self::getContainer()->get(BlogRepository::class);
        $entities = self::getContainer()->get(EntityManagerInterface::class);
        $post = $blog->post(FormattingReferenceCleanup::ID);
        self::assertInstanceOf(Post::class, $post);
        $texts = $blog->postTranslations($post->id);

        if (\in_array($edit, ['title', 'body', 'slug'], true)) {
            $first = $texts[0];
            $texts[0] = new PostTranslation($first->id, $first->postId, $first->locale, 'title' === $edit ? 'Operator title' : $first->title, 'slug' === $edit ? 'operator-reference' : $first->slug, $first->excerpt, 'body' === $edit ? 'Operator body.' : $first->bodyMarkdown);
            $blog->savePost($post, $texts);
        } elseif ('post' === $edit) {
            $blog->savePost(new Post($post->id, [], kind: 'page'), $texts);
        } elseif ('language' === $edit) {
            self::getContainer()->get(LanguageStateStore::class)->save(new LanguageState($post->id, 'de', LanguageStatus::NotPlanned));
        } elseif ('route' === $edit) {
            $pages = self::getContainer()->get(PageStore::class);
            $page = $pages->get($this->id('starter-page'));
            self::assertInstanceOf(ManagedPage::class, $page);
            $slugs = $page->slugs;
            $slugs['en'] = ['slug' => 'operator-reference', 'automatic' => false];
            $pages->run(fn () => self::getContainer()->get(Trees::class)->run('nav:footer', function () use ($pages, $page, $slugs): void {
                $pages->fence();
                $pages->save(new ManagedPage($page->id, $page->ownerId, $page->kind, $page->labels, $slugs, $page->contentId));
            }));
        } elseif ('navigation' === $edit) {
            $navigation = self::getContainer()->get(NavigationStore::class);
            $entry = $navigation->entries('nav:footer')[0];
            $navigation->save(new NavigationEntry($entry->id, $entry->labels, 'managed', $entry->targetValue, visible: true));
        } elseif ('membership' === $edit) {
            $pages = self::getContainer()->get(PageStore::class);
            $pages->run(fn () => self::getContainer()->get(Trees::class)->run('nav:footer', function () use ($pages): void {
                $pages->fence();
                $pages->save(new ManagedPage(Uuid::v7()->toRfc4122(), Uuid::v7()->toRfc4122(), 'listing', ['en' => 'Operator selection'], ['en' => ['slug' => 'operator-selection', 'automatic' => true]], null, [$this->id('starter-page')]));
            }));
        } elseif ('shared-entry' === $edit) {
            $trees = self::getContainer()->get(Trees::class);
            $trees->run(NavigationEntry::TREE, function () use ($trees): void {
                $entryId = Uuid::v7()->toRfc4122();
                $trees->insertChild(NavigationEntry::TREE, $entryId);
                self::getContainer()->get(NavigationStore::class)->save(new NavigationEntry($entryId, ['en' => 'Operator link'], 'managed', $this->id('starter-page')));
            });
        } elseif ('missing-receipt' === $edit) {
            foreach ([FormattingReferenceCleanup::RECEIPT, FormattingReferenceCleanup::PUBLICATION_RECEIPT, FormattingReferenceCleanup::ROUTING_RECEIPT] as $receipt) {
                $record = $entities->find(FixtureLoad::class, $receipt);
                self::assertInstanceOf(FixtureLoad::class, $record);
                $entities->remove($record);
            }
            $entities->flush();
        } else {
            $blog->deletePost($post->id);
        }
        $before = [$blog->post($post->id), $blog->postTranslations($post->id), self::getContainer()->get(PageStore::class)->all(), self::getContainer()->get(NavigationStore::class)->entries('nav:footer'), self::getContainer()->get(LanguageStateStore::class)->states($post->id)];
        $logger = $this->createMock(LoggerInterface::class);
        $logger->expects(\in_array($edit, ['missing-receipt', 'deleted'], true) ? self::never() : self::once())->method('warning')->with('Formatting reference cleanup preserved an edited page.', ['contentId' => $post->id]);
        $cleanup = new FormattingReferenceCleanup($blog, $entities, self::getContainer()->get(LanguageStateStore::class), self::getContainer()->get(PageStore::class), self::getContainer()->get(NavigationStore::class), self::getContainer()->get(Trees::class), $logger, __DIR__ . '/../../../../content/formatting.json');
        $cleanup->seed();
        $cleanup->seed();
        self::assertEquals($before, [$blog->post($post->id), $blog->postTranslations($post->id), self::getContainer()->get(PageStore::class)->all(), self::getContainer()->get(NavigationStore::class)->entries('nav:footer'), self::getContainer()->get(LanguageStateStore::class)->states($post->id)]);
    }

    public function testFailedCleanupRollsBackTheRouteEntryAndContentTogether(): void
    {
        self::bootKernel();
        $this->originalSeed(3);
        $blog = self::getContainer()->get(BlogRepository::class);
        $post = $blog->post(FormattingReferenceCleanup::ID);
        $translations = $blog->postTranslations(FormattingReferenceCleanup::ID);
        $failing = $this->createMock(BlogRepository::class);
        $failing->method('post')->willReturn($post);
        $failing->method('postTranslations')->willReturn($translations);
        $failing->expects(self::once())->method('deletePost')->willThrowException(new \RuntimeException('Cleanup storage failure.'));
        $entities = self::getContainer()->get(EntityManagerInterface::class);
        $pages = self::getContainer()->get(PageStore::class);
        $navigation = self::getContainer()->get(NavigationStore::class);
        $trees = self::getContainer()->get(Trees::class);
        $before = [$pages->all(), $navigation->entries('nav:footer'), $trees->nodes('nav:footer')];
        $cleanup = new FormattingReferenceCleanup($failing, $entities, self::getContainer()->get(LanguageStateStore::class), $pages, $navigation, $trees, self::createStub(LoggerInterface::class), __DIR__ . '/../../../../content/formatting.json');

        try {
            $cleanup->seed();
            self::fail('The storage failure must abort cleanup.');
        } catch (\RuntimeException $error) {
            self::assertSame('Cleanup storage failure.', $error->getMessage());
        }
        self::assertEquals($before, [$pages->all(), $navigation->entries('nav:footer'), $trees->nodes('nav:footer')]);
        self::assertEquals($post, $blog->post(FormattingReferenceCleanup::ID));
        self::assertNull($entities->find(FixtureLoad::class, FormattingReferenceCleanup::CLEANUP_RECEIPT));
        self::assertFalse($entities->isOpen(), 'A failed transaction requires a fresh command process.');
    }

    private function id(string $name): string
    {
        return Uuid::v5(Uuid::fromString(FormattingReferenceCleanup::ID), $name)->toRfc4122();
    }

    private function originalSeed(int $version): void
    {
        /** @var array<string, array{title: string, slug: string, intro: string, sourceLabel: string, examples: list<array{title: string, source: string}>}> $references */
        $references = json_decode((string) file_get_contents(__DIR__ . '/../../../../content/formatting.json'), true, 32, \JSON_THROW_ON_ERROR);
        $translations = [];
        $labels = $slugs = [];
        $fence = str_repeat(chr(96), 4);

        foreach ($references as $locale => $reference) {
            $body = $reference['intro'];

            foreach ($reference['examples'] as $example) {
                $body .= "\n\n## " . $example['title'] . "\n\n" . $example['source'] . "\n\n" . $reference['sourceLabel'] . "\n\n" . $fence . "markdown\n" . $example['source'] . "\n" . $fence;
            }
            $translations[] = new PostTranslation($this->id($locale), FormattingReferenceCleanup::ID, $locale, $reference['title'], $reference['slug'], $reference['intro'], $body);
            $labels[$locale] = $reference['title'];
            $slugs[$locale] = ['slug' => $reference['slug'], 'automatic' => true];
        }
        $published = $version > 1;
        self::getContainer()->get(BlogRepository::class)->savePost(new Post(FormattingReferenceCleanup::ID, [], $published ? 'published' : 'draft', $published ? new \DateTimeImmutable('2026-11-20') : null, kind: 'page'), $translations);
        $entities = self::getContainer()->get(EntityManagerInterface::class);
        $entities->persist(new FixtureLoad(FormattingReferenceCleanup::RECEIPT));

        if ($published) {
            $entities->persist(new FixtureLoad(FormattingReferenceCleanup::PUBLICATION_RECEIPT));
        }
        $entities->flush();

        if (3 === $version) {
            $pages = self::getContainer()->get(PageStore::class);
            $trees = self::getContainer()->get(Trees::class);
            $pages->run(fn () => $trees->run('nav:footer', function () use ($pages, $trees, $labels, $slugs, $entities): void {
                $pages->fence();
                $pageId = $this->id('starter-page');
                $entryId = $this->id('starter-footer-entry');
                $pages->save(new ManagedPage($pageId, $entryId, 'page', $labels, $slugs, FormattingReferenceCleanup::ID));
                $trees->insertChild('nav:footer', $entryId);
                self::getContainer()->get(NavigationStore::class)->save(new NavigationEntry($entryId, $labels, 'managed', $pageId, visible: false));
                $entities->persist(new FixtureLoad(FormattingReferenceCleanup::ROUTING_RECEIPT));
                $entities->flush();
            }));
        }
    }
}
