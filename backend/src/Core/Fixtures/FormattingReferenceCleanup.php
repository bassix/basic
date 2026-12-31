<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Blog\Application\BlogRepository;
use App\Core\Blog\Application\LanguageStateStore;
use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\PostTranslation;
use App\Core\Shared\Application\Seeder;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Domain\FixtureLoad;
use App\Core\Shared\Domain\TreeChildPolicy;
use App\Core\Site\Application\NavigationStore;
use App\Core\Site\Application\PageStore;
use App\Core\Site\Domain\ManagedPage;
use App\Core\Site\Domain\NavigationEntry;
use Doctrine\ORM\EntityManagerInterface;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Uid\Uuid;

/** Retire the mistaken project reference once, preserving operator changes. */
final readonly class FormattingReferenceCleanup implements Seeder
{
    public const string RECEIPT = 'starter-formatting-reference-v1';
    public const string PUBLICATION_RECEIPT = 'starter-formatting-reference-v2';
    public const string ROUTING_RECEIPT = 'starter-formatting-reference-v3';
    public const string CLEANUP_RECEIPT = 'starter-formatting-reference-removed-v1';
    public const string ID = 'd73d51db-1858-5eda-97ba-57ed4237acc1';

    public function __construct(
        private BlogRepository $blog,
        private EntityManagerInterface $entities,
        private LanguageStateStore $states,
        private PageStore $pages,
        private NavigationStore $navigation,
        private Trees $trees,
        private LoggerInterface $logger,
        #[Autowire('%kernel.project_dir%/../content/formatting.json')]
        private string $file,
        #[Autowire('%app.content_model%')]
        private string $contentModel = 'v3',
    ) {
    }

    public function seed(): void
    {
        if ('v4' === $this->contentModel) {
            return;
        }

        if (null !== $this->entities->find(FixtureLoad::class, self::CLEANUP_RECEIPT)) {
            return;
        }
        $this->pages->run(fn () => $this->trees->run('nav:footer', function (): void {
            $this->pages->fence();

            if (null !== $this->entities->find(FixtureLoad::class, self::CLEANUP_RECEIPT)) {
                return;
            }
            $seeded = null !== $this->entities->find(FixtureLoad::class, self::RECEIPT);
            $published = null !== $this->entities->find(FixtureLoad::class, self::PUBLICATION_RECEIPT);

            if (($seeded || $published) && $this->blog->post(self::ID) instanceof Post) {
                $translations = $this->originalTranslations();

                if ($this->isOriginalReference($translations, $published) && $this->originalPlacement($translations)) {
                    $pageId = Uuid::v5(Uuid::fromString(self::ID), 'starter-page')->toRfc4122();
                    $entryId = Uuid::v5(Uuid::fromString(self::ID), 'starter-footer-entry')->toRfc4122();
                    $this->pages->remove($pageId);

                    if ([] !== $this->trees->subtree('nav:footer', $entryId)) {
                        $this->trees->delete('nav:footer', $entryId, TreeChildPolicy::MoveUp);
                    }
                    $this->navigation->delete($entryId);
                    $this->blog->deletePost(self::ID);
                } else {
                    $this->logger->warning('Formatting reference cleanup preserved an edited page.', ['contentId' => self::ID]);
                }
            }
            $this->entities->persist(new FixtureLoad(self::CLEANUP_RECEIPT));
            $this->entities->flush();
        }));
    }

    /** Frozen legacy content is used only to recognize the original installation.
     * @return list<PostTranslation> */
    private function originalTranslations(): array
    {
        /** @var array<string, array{title: string, slug: string, intro: string, sourceLabel: string, examples: list<array{title: string, source: string}>}> $references */
        $references = json_decode((string) file_get_contents($this->file), true, 32, \JSON_THROW_ON_ERROR);
        $translations = [];
        $fence = str_repeat(chr(96), 4);

        foreach ($references as $locale => $reference) {
            $body = $reference['intro'];

            foreach ($reference['examples'] as $example) {
                $body .= "\n\n## " . $example['title'] . "\n\n" . $example['source'] . "\n\n" . $reference['sourceLabel'] . "\n\n" . $fence . "markdown\n" . $example['source'] . "\n" . $fence;
            }
            $translations[] = new PostTranslation(Uuid::v5(Uuid::fromString(self::ID), $locale)->toRfc4122(), self::ID, $locale, $reference['title'], $reference['slug'], $reference['intro'], $body);
        }

        return $translations;
    }

    /** A changed route or menu entry is operator content too.
     * @param list<PostTranslation> $translations */
    private function originalPlacement(array $translations): bool
    {
        $pageId = Uuid::v5(Uuid::fromString(self::ID), 'starter-page')->toRfc4122();
        $entryId = Uuid::v5(Uuid::fromString(self::ID), 'starter-footer-entry')->toRfc4122();
        $labels = $slugs = [];

        foreach ($translations as $translation) {
            $labels[$translation->locale] = $translation->title;
            $slugs[$translation->locale] = ['slug' => $translation->slug, 'automatic' => true];
        }
        $placements = array_values(array_filter($this->pages->all(), static fn (ManagedPage $page): bool => self::ID === $page->contentId));

        foreach ($this->pages->all() as $other) {
            if (\in_array($pageId, $other->members, true)) {
                return false;
            }
        }

        foreach ($this->trees->keys() as $root) {
            if (!str_starts_with($root, 'nav:')) {
                continue;
            }

            foreach ($this->navigation->entries($root) as $entry) {
                if ('managed' === $entry->targetType && $pageId === $entry->targetValue && $entryId !== $entry->id) {
                    return false;
                }
            }
        }
        $page = $this->pages->get($pageId);
        $entries = array_values(array_filter($this->navigation->entries('nav:footer'), static fn (NavigationEntry $entry): bool => $entryId === $entry->id));

        if (!$page instanceof ManagedPage) {
            return [] === $placements && [] === $entries;
        }

        return 1 === \count($placements)
            && get_object_vars($page) === get_object_vars(new ManagedPage($pageId, $entryId, 'page', $labels, $slugs, self::ID))
            && 1 === \count($entries)
            && get_object_vars($entries[0]) === get_object_vars(new NavigationEntry($entryId, $labels, 'managed', $pageId, visible: false))
            && 1 === \count($this->trees->subtree('nav:footer', $entryId));
    }

    /** @param list<PostTranslation> $translations */
    private function isOriginalReference(array $translations, bool $published): bool
    {
        $post = $this->blog->post(self::ID);

        if (!$post instanceof Post || ($published && 'published' !== $post->status)) {
            return false;
        }
        $original = new Post(self::ID, [], $published ? 'published' : 'draft', $published ? $post->publishedAt : null, kind: 'page');

        if (get_object_vars($post) !== get_object_vars($original) || [] !== $this->states->states(self::ID)) {
            return false;
        }
        $stored = array_column($this->blog->postTranslations(self::ID), null, 'locale');

        if (\count($stored) !== \count($translations)) {
            return false;
        }

        return array_all($translations, static fn (PostTranslation $translation): bool => isset($stored[$translation->locale]) && get_object_vars($stored[$translation->locale]) === get_object_vars($translation));
    }
}
