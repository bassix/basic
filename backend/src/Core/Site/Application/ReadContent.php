<?php

declare(strict_types=1);

namespace App\Core\Site\Application;

use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\Trees;
use App\Core\Site\Domain\ManagedPage;
use App\Core\Site\Domain\Settings;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Security\Core\Authorization\AuthorizationCheckerInterface;
use Symfony\Component\Uid\Uuid;

/** The separated Content area: every page and post with its language states and its placements in the structure. */
final readonly class ReadContent
{
    public const array SORTS = ['title', 'languages', 'status', 'appearsIn', 'changed', 'publication'];
    private const int MAX_SEARCH = 100;
    private const int MAX_PAGE_SIZE = 100;

    public function __construct(private PageContent $content, private PageStore $pages, private PageRoutes $routes, private NavigationRoots $roots, private NavigationStore $entries, private Trees $trees, private AuthorizationCheckerInterface $authorization, private ?PostPlacement $posts = null)
    {
    }

    /** @return array<string, mixed> */
    public function list(string $search = '', ?string $status = null, ?string $language = null, bool $notPlaced = false, ?string $kind = null, ?string $sort = null, string $direction = 'desc', int $page = 1, int $pageSize = 25, ?string $tag = null): array
    {
        $search = trim($search);
        $sort ??= 'post' === $kind ? 'publication' : 'changed';

        if (null !== $tag && !Uuid::isValid($tag)) {
            throw new Rejected(Rejection::InvalidRequest);
        }

        if (mb_strlen($search) > self::MAX_SEARCH || !mb_check_encoding($search, 'UTF-8') || 1 === preg_match('/[\p{Cc}\p{Cf}]/u', $search) || (null !== $status && !\in_array($status, ['draft', 'scheduled', 'published', 'expired', 'trash'], true)) || (null !== $language && !\in_array($language, Settings::LOCALES, true)) || (null !== $kind && !\in_array($kind, ['page', 'post'], true)) || !\in_array($sort, self::SORTS, true) || !\in_array($direction, ['asc', 'desc'], true) || $page < 1 || $page > 100000 || $pageSize < 1 || $pageSize > self::MAX_PAGE_SIZE) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $placements = $this->placements();
        $rows = [];

        $index = $this->content->index($search, $status, $language, $kind, $notPlaced ? array_map(strval(...), array_keys($placements['placements'])) : null, $tag, 'publication' === $sort ? $direction : null);

        $trash = 'trash' === $status ? $index : $this->content->index($search, 'trash', $language, $kind, $notPlaced ? array_map(strval(...), array_keys($placements['placements'])) : null, $tag, 'publication' === $sort ? $direction : null);

        foreach ($index['rows'] as $row) {
            $rows[] = $this->item($row, $placements);
        }
        $sign = 'desc' === $direction ? -1 : 1;
        usort($rows, function (array $a, array $b) use ($sort, $sign): int {
            if ('publication' === $sort) {
                $missing = (null === $a['publishedAt'] ? 1 : 0) <=> (null === $b['publishedAt'] ? 1 : 0);
                $order = $sign * $this->compare($sort, $a, $b);

                return 0 !== $missing ? $missing : (0 !== $order ? $order : strcmp((string) $b['id'], (string) $a['id']));
            }

            return $sign * (0 !== ($order = $this->compare($sort, $a, $b)) ? $order : strcmp((string) $a['id'], (string) $b['id']));
        });

        return ['items' => \array_slice($rows, ($page - 1) * $pageSize, $pageSize), 'total' => \count($rows), 'page' => $page, 'pages' => max(1, (int) ceil(\count($rows) / $pageSize)), 'pageSize' => $pageSize, 'routesRevision' => $this->authorization->isGranted('navigation.write') ? $this->routes->revision() : '', 'truncated' => $index['truncated'], 'trashTotal' => count($trash['rows']), 'trashTruncated' => $trash['truncated']];
    }

    /**
     * The dashboard numbers in one pass over the content index: publication states per kind, pages without a placement
     * and the newest changes. Same placement data and the same cap as the list, so the numbers match the filtered lists.
     *
     * @param 'page'|'post'|null $kind Applied by the index before its cap, just like list(kind: ...).
     *
     * @return array{pages: array<string, int>, posts: array<string, int>, truncated: bool, recent: list<array<string, mixed>>}
     */
    public function summary(int $recent = 5, ?string $kind = null): array
    {
        $placements = $this->placements();
        $index = $this->content->index('', null, null, $kind);
        $counts = ['page' => ['published' => 0, 'draft' => 0, 'scheduled' => 0, 'expired' => 0, 'notPlaced' => 0], 'post' => ['published' => 0, 'draft' => 0, 'scheduled' => 0, 'expired' => 0, 'notPlaced' => 0]];
        $items = [];

        foreach ($index['rows'] as $row) {
            $item = $this->item($row, $placements);
            $kind = 'post' === $row['kind'] ? 'post' : 'page';
            ++$counts[$kind][(string) $row['publicationState']];

            if ([] === $item['placements']) {
                ++$counts[$kind]['notPlaced'];
            }
            $items[] = $item;
        }
        usort($items, static fn (array $a, array $b): int => (0 !== ($order = strtotime((string) ($b['changedAt'] ?? '@0')) <=> strtotime((string) ($a['changedAt'] ?? '@0'))) ? $order : strcmp((string) $a['id'], (string) $b['id'])));

        return [
            'pages'     => $counts['page'],
            'posts'     => $counts['post'],
            'truncated' => $index['truncated'],
            'recent'    => array_map(static fn (array $item): array => ['id' => $item['id'], 'kind' => $item['kind'], 'title' => $item['title'], 'publicationState' => $item['publicationState'], 'changedAt' => $item['changedAt'], 'visibleFrom' => $item['visibleFrom'] ?? null, 'visibleUntil' => $item['visibleUntil'] ?? null], \array_slice($items, 0, $recent)),
        ];
    }

    /** One content item with its placements; the same shape as a list item plus the route revision.
     * @return array<string, mixed> */
    public function get(string $id): array
    {
        $row = $this->content->row($id) ?? throw new NotFoundHttpException();

        $placements = $this->placements();
        $item = $this->item($row, $placements);

        if ('post' === $row['kind'] && $this->authorization->isGranted('blog.publish') && true === $this->posts?->enabled()) {
            $item['blogListings'] = [];
            $movable = $this->posts->movable($id);

            foreach ($this->posts->listings() as $listing) {
                $selected = in_array($listing->id, $placements['memberships'][$id] ?? [], true);

                if ([] !== $item['placements'] && !$movable && !$selected) {
                    continue;
                }
                $item['blogListings'][] = ['id' => $listing->id, 'labels' => ($placements['hidden'][$listing->ownerId] ?? true) ? null : $listing->labels, 'published' => $listing->published, 'selected' => $selected];
            }
        }

        return [...$item, 'routesRevision' => $this->authorization->isGranted('navigation.write') ? $this->routes->revision() : ''];
    }

    /** @param array<string, mixed> $row
     * @param array{hidden:array<string,bool>,memberships:array<string,list<string>>,placements: array<string, list<array<string, mixed>>>, appearsIn: array<string, list<array<string, mixed>>>} $placements
     *
     * @return array<string, mixed> */
    private function item(array $row, array $placements): array
    {
        /** @var list<array{locale: string, title: string}> $languages */
        $languages = $row['languages'];
        $item = [...$row, 'title' => $this->title($languages), 'placements' => $placements['placements'][$row['id']] ?? [], 'appearsIn' => $placements['appearsIn'][$row['id']] ?? []];
        $item['mismatches'] = array_values(array_filter([
            'post' === $row['kind'] && [] !== $item['placements'] && (!isset($placements['memberships'][$row['id']]) || true !== $this->posts?->enabled()) ? 'post_placed_as_page' : null,
            'page' === $row['kind'] && [] !== $item['appearsIn'] ? 'page_in_listing' : null,
        ]));

        return $item;
    }

    /** @param array<string, mixed> $a
     * @param array<string, mixed> $b */
    private function compare(string $sort, array $a, array $b): int
    {
        /** @var list<array{locale: string, title: string}> $la */
        $la = $a['languages'];

        /** @var list<array{locale: string, title: string}> $lb */
        $lb = $b['languages'];

        /** @var list<mixed> $pa */
        $pa = $a['appearsIn'];

        /** @var list<mixed> $pb */
        $pb = $b['appearsIn'];
        $state = ['draft' => 0, 'scheduled' => 1, 'published' => 2, 'expired' => 3];

        return match ($sort) {
            'title'       => strcmp(mb_strtolower((string) $a['title'], 'UTF-8'), mb_strtolower((string) $b['title'], 'UTF-8')),
            'languages'   => 0 !== ($by = \count($la) <=> \count($lb)) ? $by : strcmp(implode(',', array_column($la, 'locale')), implode(',', array_column($lb, 'locale'))),
            'status'      => $state[$a['publicationState']] <=> $state[$b['publicationState']],
            'appearsIn'   => \count($pa) <=> \count($pb),
            'publication' => new \DateTimeImmutable((string) ($a['publishedAt'] ?? '@0')) <=> new \DateTimeImmutable((string) ($b['publishedAt'] ?? '@0')),
            default       => strtotime((string) ($a['changedAt'] ?? '@0')) <=> strtotime((string) ($b['changedAt'] ?? '@0')),
        };
    }

    /** @param list<array{locale: string, title: string}> $languages */
    private function title(array $languages): string
    {
        foreach ($languages as $row) {
            if ('en' === $row['locale']) {
                return $row['title'];
            }
        }

        return $languages[0]['title'] ?? '';
    }

    /** @return array{hidden:array<string,bool>,memberships:array<string,list<string>>,placements: array<string, list<array<string, mixed>>>, appearsIn: array<string, list<array<string, mixed>>>} */
    private function placements(): array
    {
        // Header/Footer administrators see every entry; other readers only the public placement data, hidden ones without labels.
        $full = $this->authorization->isGranted('navigation.write');
        $paths = $this->routes->localizedPaths(!$full);
        $pages = [];

        foreach ($this->pages->all() as $page) {
            $pages[$page->id] = $page;
        }
        $result = $hiddenNode = [];

        foreach ($this->roots->roots() as $root) {
            $byId = [];

            foreach ($this->entries->entries($root->id) as $entry) {
                $byId[$entry->id] = $entry;
            }

            foreach ($this->trees->nodes($root->id) as $node) {
                $hiddenNode[$node->id] = !($byId[$node->id]->visible ?? false) || (null !== $node->parentId && ($hiddenNode[$node->parentId] ?? false));
                $entry = $byId[$node->id] ?? null;
                $page = null !== $entry && 'managed' === $entry->targetType ? ($pages[$entry->targetValue] ?? null) : null;

                if (!$page instanceof ManagedPage || 'page' !== $page->kind || null === $page->contentId) {
                    continue;
                }
                $trail = [];
                $hidden = false;

                foreach ([...$this->trees->ancestors($root->id, $node->id), $node] as $position) {
                    $hidden = $hidden || !($byId[$position->id]->visible ?? false);
                    $trail[] = ['id' => $position->id, 'labels' => isset($byId[$position->id]) ? $byId[$position->id]->labels : []];
                }

                if (!$full && $hidden) {
                    $result[$page->contentId][] = ['hidden' => true, 'root' => $root->id];

                    continue;
                }
                $result[$page->contentId][] = ['entryId' => $node->id, 'pageId' => $page->id, 'root' => $root->id, 'rootLabels' => $root->labels, 'owner' => $page->ownerId === $node->id, 'path' => $trail, 'urls' => $paths[$page->id] ?? []];
            }
        }
        $appears = $memberships = [];

        foreach ($pages as $listing) {
            if ('listing' !== $listing->kind) {
                continue;
            }
            $hidden = !$full && ($hiddenNode[$listing->ownerId] ?? false);

            foreach ($listing->members as $member) {
                $contentId = $pages[$member]->contentId ?? null;

                if (null !== $contentId) {
                    $memberships[$contentId][] = $listing->id;

                    if (!$full && !$listing->published) {
                        continue;
                    }
                    // A hidden Listing (or one below a hidden entry) is reported without labels and URLs, like a hidden placement.
                    $appears[$contentId][] = $hidden ? ['hidden' => true, 'pageId' => $listing->id] : ['pageId' => $listing->id, 'labels' => $listing->labels, 'urls' => $paths[$listing->id] ?? []];
                }
            }
        }

        return ['hidden' => $full ? array_fill_keys(array_keys($hiddenNode), false) : $hiddenNode, 'memberships' => $memberships, 'placements' => $result, 'appearsIn' => $appears];
    }
}
