<?php

declare(strict_types=1);

namespace App\Core\Blog\Infrastructure;

use App\Core\Blog\Application\BlogBody;
use App\Core\Blog\Application\BlogRepository;
use App\Core\Blog\Application\LanguageStateStore;
use App\Core\Blog\Domain\BlogContent;
use App\Core\Blog\Domain\LanguageStatus;
use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\Snapshot;
use App\Core\Content\Application\Blocks\PublicBlocks;
use App\Core\Media\Application\PublicMediaUses;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Module\ModuleRegistry;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\DependencyInjection\Attribute\AsAlias;

/**
 * The current public image uses of published content: teaser, Markdown body and blocks, in exactly the languages and the
 * version visitors see. A content with language states counts a language only while it is published, from its published
 * snapshot (an image only in a draft language is no public use); a content without states is on the legacy model and
 * counts the stored rows of every language.
 */
#[AsAlias(PublicMediaUses::class)]
final readonly class CurrentBlogImages implements PublicMediaUses
{
    public function __construct(private EntityManagerInterface $entities, private BlogBody $body, private PublicBlocks $blocks, private BlogRepository $blog, private LanguageStateStore $states, private ModuleGate $gate)
    {
    }

    public function revision(): string
    {
        $parser = hash_file('sha256', __DIR__ . '/Markdown/BodyMediaBlocks.php');
        $file = new \ReflectionClass(PublicBlocks::class)->getFileName();
        $blocks = false === $file ? false : hash_file('sha256', $file);

        return false === $parser || false === $blocks ? throw new \RuntimeException('Public image parser unavailable.') : hash('sha256', $parser . $blocks . ($this->gate->isActive(ModuleRegistry::BLOG) ? '' : ':pages'));
    }

    public function at(\DateTimeImmutable $time): array
    {
        $kinds = $this->gate->isActive(ModuleRegistry::BLOG) ? ['page', 'post'] : ['page'];
        $evidence = [];
        $after = '';

        do {
            /** @var list<Post> $posts */
            $posts = $this->entities->createQueryBuilder()->select('p')->from(Post::class, 'p')
                ->where('p.kind IN (:kinds) AND p.trashed = false AND p.status = :status AND p.publishedAt IS NOT NULL AND p.id > :after')->setParameter('kinds', $kinds)->setParameter('status', 'published')->setParameter('after', $after)->orderBy('p.id', 'ASC')->setMaxResults(100)->getQuery()->getResult();

            foreach ($posts as $post) {
                $after = $post->id;

                foreach ($this->uses($post) as $use) {
                    $common = ['source' => 'blog', 'sourceId' => $post->id, 'sourceVersion' => $post->version, 'locale' => $use['locale'], 'bodyDigest' => hash('sha256', $use['body']), 'publishedAt' => $post->publishedAt?->format(DATE_ATOM) ?? '', 'state' => ($post->publishedAt ?? $time) <= $time ? 'current' : 'scheduled'];

                    if (null !== $use['teaser']) {
                        $evidence[] = ['assetId' => $use['teaser'], 'placement' => 'teaser'] + $common;
                    }

                    // Exactly the renderer's parser, once per eligible body, never UUID substring matching.
                    foreach ($this->body->imageIds($use['body']) as $id) {
                        $evidence[] = ['assetId' => $id, 'placement' => 'body'] + $common;
                    }

                    foreach ($use['blocks'] as $id) {
                        $evidence[] = ['assetId' => $id, 'placement' => 'block'] + $common;
                    }
                }
            }
        } while (100 === \count($posts));
        usort($evidence, static fn (array $a, array $b): int => [$a['assetId'], $a['sourceId'], $a['locale'], $a['placement']] <=> [$b['assetId'], $b['sourceId'], $b['locale'], $b['placement']]);

        return $evidence;
    }

    /** @return list<array{locale: string, body: string, teaser: ?string, blocks: list<string>}> */
    private function uses(Post $post): array
    {
        $states = $this->states->states($post->id);
        $uses = [];

        if ([] === $states) {
            foreach ($this->blog->postTranslations($post->id) as $row) {
                if (\in_array($row->locale, BlogContent::LOCALES, true)) {
                    $uses[] = ['locale' => $row->locale, 'body' => $row->bodyMarkdown, 'teaser' => $post->teaserMediaId, 'blocks' => $this->blocks->mediaIds($post->id, $row->locale)];
                }
            }

            return $uses;
        }

        foreach ($states as $locale => $state) {
            $snapshot = LanguageStatus::Published === $state->status && null !== $state->publishedSnapshotId ? $this->states->snapshot($state->publishedSnapshotId) : null;

            if ($snapshot instanceof Snapshot && \in_array($locale, BlogContent::LOCALES, true)) {
                $uses[] = ['locale' => $locale, 'body' => $snapshot->bodyMarkdown, 'teaser' => $snapshot->teaserMediaId, 'blocks' => $this->blocks->mediaIdsOf($snapshot->blockObjects(), $locale)];
            }
        }

        return $uses;
    }
}
