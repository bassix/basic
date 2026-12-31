<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Blog\Application\BlogRepository;
use App\Core\Blog\Application\TaxonomyRepository;
use App\Core\Blog\Domain\BlogContent;
use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\PostTranslation;
use App\Core\Blog\Domain\Term;
use App\Core\Blog\Domain\TermTranslation;
use App\Core\Media\Application\MediaWriteLock;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Trees;
use App\Core\Shared\Domain\FixtureLoad;
use App\Core\Site\Application\PageContentLifecycle;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\String\Slugger\AsciiSlugger;
use Symfony\Component\Uid\Uuid;
use Symfony\Component\Yaml\Yaml;

/** Specific fictional content belongs to the starter demo, never to the generic blog seed. */
final readonly class BlogDemo
{
    public const string RECEIPT = 'demo-blog-v1';

    public function __construct(
        private BlogRepository $blog,
        private EntityManagerInterface $entities,
        private Trees $trees,
        private TaxonomyRepository $taxonomy,
        private MediaWriteLock $lock,
        private Clock $clock,
        private PageDemo $pages,
        private PageContentLifecycle $pageContent,
        #[Autowire('%kernel.project_dir%/../fixtures/demo')]
        private string $directory,
        #[Autowire('%app.content_model%')]
        private string $contentModel = 'v3',
        private ?V4BlogDemo $v4 = null,
    ) {
    }

    public function load(): bool
    {
        if ('v4' === $this->contentModel) {
            if (null !== $this->entities->find(FixtureLoad::class, self::RECEIPT)) {
                return false;
            }
            ($this->v4 ?? throw new \LogicException('Missing v4 blog writer.'))->seed();
        }
        $imported = $records = [];
        $loaded = $this->pageContent->run(function () use (&$imported, &$records): bool {
            return $this->lock->run(function () use (&$imported, &$records): bool {
                if (null !== $this->entities->find(FixtureLoad::class, self::RECEIPT)) {
                    return false;
                }

                return $this->trees->run(Term::TREE, function () use (&$imported, &$records): bool {
                    $this->pageContent->fence();

                    if (null !== $this->entities->find(FixtureLoad::class, self::RECEIPT)) {
                        return false;
                    }

                    /** @var array{categories: array<string, list<string>>, posts: array<string, array{daysAgo: int, categories: list<string>, image?: string, status?: string}>} $data */
                    $data = Yaml::parseFile($this->directory . '/blog.yaml');
                    $categories = [];
                    $position = 0;
                    $this->taxonomy->initialize();

                    foreach ($this->blog->terms() as $term) {
                        $position = max($position, $term->sortOrder);
                    }

                    foreach ($data['categories'] as $key => $names) {
                        $id = 'v4' === $this->contentModel ? Uuid::v5(Uuid::fromString('b3a6f0de-5c1e-5a3f-9d3b-6c1f2a0e7d41'), self::RECEIPT . ':category:' . $key)->toRfc4122() : Uuid::v7()->toRfc4122();

                        if ('v4' === $this->contentModel && $this->blog->term($id) instanceof Term) {
                            $categories[$key] = $id;

                            continue;
                        }
                        $translations = [];

                        foreach (BlogContent::LOCALES as $index => $locale) {
                            $name = $names[$index];
                            $slug = new AsciiSlugger($locale)->slug($name)->lower()->toString();
                            $this->unique('categories', $locale, $slug, $id);
                            $translations[] = new TermTranslation(Uuid::v7()->toRfc4122(), $id, $locale, $name, $slug);
                        }
                        $this->trees->insertChild(Term::TREE, $id);
                        $this->blog->saveTerm(new Term($id, ++$position), $translations);
                        $categories[$key] = $id;
                    }
                    $now = $this->clock->now();

                    foreach ($data['posts'] as $key => $row) {
                        $id = Uuid::v7()->toRfc4122();
                        $translations = [];
                        $publishedAt = $now->modify(sprintf('%+d days', -$row['daysAgo']));

                        foreach (BlogContent::LOCALES as $locale) {
                            $translations[] = $this->translation($key, $locale, $id, $publishedAt);
                        }
                        // Only existing, explicitly keyed fixture media may be reused; never select an operator upload.
                        $image = isset($row['image']) ? $this->entities->getRepository(MediaAsset::class)->findOneBy(['key' => $row['image'], 'status' => 'ready']) : null;
                        $post = new Post($id, array_map(static fn (string $key): string => $categories[$key], $row['categories']), $row['status'] ?? 'published', $publishedAt, $image?->id, updatedAt: $now);

                        if ('v4' === $this->contentModel) {
                            $records[] = ['post' => $post, 'translations' => $translations, 'topic' => $key];
                        } else {
                            $this->blog->savePost($post, $translations);
                        }
                        $imported[] = $id;
                    }

                    if ('v3' === $this->contentModel) {
                        $this->entities->persist(new FixtureLoad(self::RECEIPT));
                        $this->entities->flush();
                    }

                    return true;
                });
            });
        });

        if ($loaded && 'v4' === $this->contentModel) {
            ($this->v4 ?? throw new \LogicException('Missing v4 blog writer.'))->load($records);
        }

        return ($loaded && 'v3' === $this->contentModel && $this->pages->load($imported)) || $loaded;
    }

    private function translation(string $key, string $locale, string $postId, \DateTimeImmutable $publishedAt): PostTranslation
    {
        $text = file_get_contents($this->directory . '/blog/' . $key . '.' . $locale . '.md');

        if (false === $text || !str_starts_with($text, "---\n") || !str_contains($text, "\n---\n")) {
            throw new \RuntimeException('Missing blog fixture front matter.');
        }
        [$header, $body] = explode("\n---\n", substr($text, 4), 2);

        /** @var array{title: string, slug: string, excerpt: string} $meta */
        $meta = Yaml::parse($header);

        if ('v3' === $this->contentModel) {
            $this->unique('posts', $locale, $meta['slug'], $postId);
        }

        $eventDate = $publishedAt->modify('+14 days')->format('Y-m-d');

        return new PostTranslation(Uuid::v7()->toRfc4122(), $postId, $locale, $meta['title'], $meta['slug'], str_replace('{{eventDate}}', $eventDate, $meta['excerpt']), str_replace('{{eventDate}}', $eventDate, trim($body)));
    }

    private function unique(string $kind, string $locale, string $slug, string $id): void
    {
        if ($this->blog->slugUsed($kind, $locale, $slug, $id)) {
            throw new \RuntimeException('A demo slug is already in use; no demo data was imported.');
        }
    }
}
