<?php

declare(strict_types=1);

namespace App\Core\Blog\Infrastructure;

use App\Core\Blog\Application\BlogBody;
use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\PostTranslation;
use App\Core\Content\Application\Blocks\BlockMediaReferences;
use App\Core\Media\Application\MediaUsageProvider;
use App\Core\Site\Application\SiteBrandReader;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\HttpFoundation\RequestStack;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;

final readonly class BlogMediaUsages implements MediaUsageProvider
{
    public function __construct(private EntityManagerInterface $entities, private AuthorizationCheckerInterface $authorization, private SiteBrandReader $site, private RequestStack $requests, private BlogBody $body, private BlockMediaReferences $references)
    {
    }

    public function usages(string $assetId, bool $permittedOnly = true): array
    {
        if ($permittedOnly && !$this->authorization->isGranted('blog.read')) {
            return [];
        }
        $default = ($this->site)()->defaultLocale ?? '';
        $locale = $permittedOnly ? ($this->requests->getCurrentRequest()?->query->getString('locale', $default) ?? $default) : $default;

        /** @var list<array{id: string}> $posts */
        $posts = $this->entities->createQueryBuilder()->select('p.id')->from(Post::class, 'p')->where('p.teaserMediaId = :id')->setParameter('id', $assetId)->getQuery()->getArrayResult();
        $ids = array_fill_keys(array_column($posts, 'id'), true);

        // Every fenced block has a literal three-character fence, even with escaped JSON IDs/info strings.
        // Filtering by the raw UUID would miss references that the common parser decodes and renders.
        // A link to a document by its id (#2598) holds the id as it is written, in any case of its letters.
        /** @var list<array{postId: string, bodyMarkdown: string}> $sources */
        $sources = $this->entities->createQueryBuilder()->select('t.postId, t.bodyMarkdown')->from(PostTranslation::class, 't')
            ->where('t.bodyMarkdown LIKE :backticks OR t.bodyMarkdown LIKE :tildes OR LOWER(t.bodyMarkdown) LIKE :link')->setParameter('backticks', '%```%')->setParameter('tildes', '%~~~%')->setParameter('link', '%media:' . strtolower($assetId) . '%')->getQuery()->getArrayResult();

        foreach ($sources as $source) {
            if (\in_array(strtolower($assetId), [...$this->body->imageIds($source['bodyMarkdown']), ...$this->body->documentIds($source['bodyMarkdown'])], true)) {
                $ids[$source['postId']] = true;
            }
        }

        foreach ($this->references->contentIds($assetId) as $contentId) {
            $ids[$contentId] = true;
        }
        ksort($ids);
        $versions = [];

        if (!$permittedOnly && [] !== $ids) {
            /** @var list<array{id: string, version: int}> $rows */
            $rows = $this->entities->createQueryBuilder()->select('p.id, p.version')->from(Post::class, 'p')->where('p.id IN (:ids)')->setParameter('ids', array_keys($ids))->getQuery()->getArrayResult();
            $versions = array_column($rows, 'version', 'id');
        }
        $items = [];

        foreach (array_keys($ids) as $postId) {
            // Shared block tables also hold v4 Content; that owner publishes its own usage links.
            if (!$this->entities->find(Post::class, $postId) instanceof Post) {
                continue;
            }

            /** @var list<array{locale: string, title: string}> $titles */
            $titles = $this->entities->createQueryBuilder()->select('t.locale, t.title')->from(PostTranslation::class, 't')->where('t.postId = :id')->setParameter('id', $postId)->orderBy('t.locale', 'ASC')->getQuery()->getArrayResult();
            $labels = array_column($titles, 'title', 'locale');
            $label = array_find([$labels[$locale] ?? '', $labels[$default] ?? '', ...array_values($labels)], static fn (string $label): bool => '' !== trim($label)) ?? 'Untitled post';

            // The non-public projection feeds only the confirmation hash. Even another placement in an already-used
            // post must invalidate a preview; public labels and response fields remain unchanged.
            if (!$permittedOnly) {
                $label = hash('sha256', $label . ':' . ($versions[$postId] ?? 0));
            }
            $items[] = ['type' => 'blog_post', 'id' => $postId, 'label' => $label, 'href' => '/admin/content/' . $postId];
        }

        return $items;
    }

}
