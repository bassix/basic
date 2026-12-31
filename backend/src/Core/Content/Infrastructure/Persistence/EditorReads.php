<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Content\Application\Blocks\BlockStore;
use App\Core\Content\Application\ContentModel;
use App\Core\Content\Application\PagePublication;
use App\Core\Content\Domain\Block;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Domain\ComposedText;
use App\Core\Site\Application\SiteBrandReader;
use Doctrine\DBAL\ArrayParameterType;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HttpFoundation\RequestStack;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

/** @phpstan-type EditorLanguage array{locale: string, state: string, unpublishedChanges: bool}
 * @phpstan-type EditorUsage array{pageId: string, title: string, type: string, path: string, publishedLanguages: list<string>}
 * @phpstan-type EditorSummary array{id: string, version: int, name: string, type: string, blockTypes: list<string>, trashed: bool, languages: list<EditorLanguage>, usedOn: list<EditorUsage>, usedOnCount: int, usedOnMore: int, updatedAt: ?string} */
final readonly class EditorReads
{
    public const string PAGE_DESCENDANTS_SQL = 'SELECT DISTINCT ancestor_page.id AS page_id FROM page ancestor_page JOIN tree_node ancestor ON ancestor.id = ancestor_page.node_id JOIN tree_node child ON child.tree_key = ancestor.tree_key AND child.lft > ancestor.lft AND child.rgt < ancestor.rgt JOIN page descendant ON descendant.node_id = child.id AND descendant.trashed = FALSE WHERE ancestor_page.id IN (?)';

    private const array ADMIN_LOCALES = ['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'];

    public function __construct(private Connection $db, private BlockStore $blocks, private ContentModel $model, private SiteLanguages $languages, private SiteBrandReader $site, private RequestStack $requests, #[Autowire('%app.default_locale%')] private string $defaultLocale, private PagePublication $publication, private ?PublishedTypes $types = null)
    {
    }

    /** The list and the editor must capture the same revisions as the states they display.
     * @param array<array-key,array<string,mixed>> $languages */
    public static function publicationRevision(array $languages): string
    {
        $versions = [];

        foreach ($languages as $language) {
            $versions[(string) $language['locale']] = (int) $language['version'];
        }
        ksort($versions);

        return hash('sha256', json_encode($versions, \JSON_THROW_ON_ERROR));
    }

    /** @return array<string, mixed> */
    public function page(string $id): array
    {
        $this->model->requireV4();
        $page = $this->db->fetchAssociative('SELECT p.*, n.tree_key, n.parent_id, n.lft, n.rgt, page_descendants.page_id AS descendant_page FROM page p JOIN tree_node n ON n.id = p.node_id LEFT JOIN (' . self::PAGE_DESCENDANTS_SQL . ') page_descendants ON page_descendants.page_id = p.id WHERE p.id = ?', [[$id], $id], [ArrayParameterType::STRING, Types::STRING]);

        if (false === $page) {
            throw new NotFoundHttpException();
        }
        $translations = $former = [];

        foreach ($this->db->fetchAllAssociative('SELECT locale, path FROM page_path WHERE page_id = ? AND current = ? ORDER BY path', [$id, false], [Types::STRING, Types::BOOLEAN]) as $row) {
            $former[(string) $row['locale']][] = '/' . $row['locale'] . ('' === $row['path'] ? '' : '/' . $row['path']);
        }
        $paths = new EditorPathRead($this->db)->page($id);

        foreach ($this->db->fetchAllAssociative('SELECT * FROM page_translation WHERE page_id = ? ORDER BY locale', [$id]) as $row) {
            $locale = (string) $row['locale'];
            $path = (string) ($paths[$locale] ?? '');
            $parent = '' === $row['slug'] ? '' : substr($path, 0, max(0, \strlen($path) - \strlen((string) $row['slug'])));
            $translations[] = [
                'locale'          => $locale,
                'title'           => $row['title'],
                'slug'            => $row['slug'],
                'slugAutomatic'   => self::flag($row['slug_automatic']),
                'excerpt'         => $row['excerpt'],
                'eyebrow'         => $row['eyebrow'],
                'teaserCaption'   => (string) $row['teaser_caption'],
                'seoTitle'        => $row['seo_title'],
                'metaDescription' => $row['meta_description'],
                'noindex'         => self::flag($row['noindex']),
                'nofollow'        => self::flag($row['nofollow']),
                'path'            => '/' . $locale . ('' === $path ? '' : '/' . $path),
                'parentPath'      => '/' . $locale . '/' . $parent,
                'formerPaths'     => $former[$locale] ?? [],
            ];
        }
        $placements = $this->db->fetchAllAssociative('SELECT content_id, zone, position FROM page_content WHERE page_id = ? ORDER BY position', [$id]);
        $contents = $this->summaries(array_values(array_map(strval(...), array_column($placements, 'content_id'))), true);
        $ordered = [];

        foreach ($placements as $placement) {
            $summary = $contents[(string) $placement['content_id']] ?? null;

            if (null !== $summary) {
                unset($summary['id']);
                $ordered[] = ['contentId' => $placement['content_id'], 'position' => (int) $placement['position'], 'zone' => $placement['zone'], ...$summary];
            }
        }
        $languages = $this->publication->languages($id);

        return [
            'commentsOpen'        => self::flag($page['comments_open']),
            'id'                  => $id,
            'version'             => (int) $page['version'],
            'publicationRevision' => self::publicationRevision($languages),
            'type'                => $page['type'],
            'listingType'         => $page['listing_type'],
            'members'             => json_decode((string) $page['members'], true, 8, \JSON_THROW_ON_ERROR),
            'includeSubListings'  => self::flag($page['include_sub_listings']),
            'entryId'             => $page['node_id'],
            'root'                => $page['tree_key'],
            'home'                => \in_array('', $paths, true),
            'hasDescendants'      => null !== $page['descendant_page'],
            'trashed'             => self::flag($page['trashed']),
            'translations'        => $translations,
            'languages'           => $languages,
            'contents'            => $ordered,
            'teaserMediaId'       => $page['teaser_media_id'],
            'publishedAt'         => self::date($page['published_at']),
            'visibleFrom'         => self::date($page['visible_from']),
            'visibleUntil'        => self::date($page['visible_until']),
            'categoryIds'         => array_map(strval(...), $this->db->fetchFirstColumn(
                'SELECT term_id FROM page_category WHERE page_id = ? ORDER BY term_id',
                [$id],
            )),
            'tagIds' => array_map(strval(...), $this->db->fetchFirstColumn('SELECT term_id FROM page_tag WHERE page_id = ? ORDER BY term_id', [$id])),
        ];
    }

    /** @return array<string, mixed> */
    public function content(string $id): array
    {
        $this->model->requireV4();
        $summary = $this->summaries([$id])[$id] ?? throw new NotFoundHttpException();

        return [...$summary, 'blocks' => $this->blockRows($id)];
    }

    /** @return list<array<string, mixed>> */
    public function blockRows(string $id): array
    {
        return array_map(static fn (Block $block): array => $block->toArray(), $this->blocks->find($id));
    }

    /** @param array<string, mixed> $query
     * @return array{items: list<array<string, mixed>>, total: int, activeTotal: int, trashTotal: int, page: int, pages: int} */
    public function picker(array $query): array
    {
        $this->model->requireV4();
        $this->usageLocales();
        $selection = new ContentListRead($this->db, $this->languages)->select($query);
        $summaries = $this->summaries($selection['ids'], true);
        $items = array_values(array_map(static fn (string $id): array => $summaries[$id], $selection['ids']));
        unset($selection['ids']);

        return ['items' => $items, ...$selection];
    }

    /** @param list<string> $ids
     * @return array<string, EditorSummary> */
    public function summaries(array $ids, bool $truncate = false, bool $interfaceLanguage = true): array
    {
        $preferred = $interfaceLanguage ? $this->usageLocales() : [$this->siteLocale()];

        if ([] === $ids) {
            return [];
        }
        $rows = $this->db->fetchAllAssociative('SELECT * FROM content WHERE id IN (?) ORDER BY name, id', [$ids], [ArrayParameterType::STRING]);
        $blocks = $texts = $states = $usages = $changes = [];

        foreach ($this->db->fetchAllAssociative('SELECT content_id, type FROM content_block WHERE content_id IN (?) ORDER BY position', [$ids], [ArrayParameterType::STRING]) as $row) {
            $blocks[(string) $row['content_id']][] = (string) $row['type'];
        }

        foreach ($this->db->fetchAllAssociative('SELECT DISTINCT b.content_id, t.locale FROM content_block b JOIN content_block_text t ON t.block_id = b.block_id WHERE b.content_id IN (?)', [$ids], [ArrayParameterType::STRING]) as $row) {
            $texts[(string) $row['content_id']][(string) $row['locale']] = true;
        }

        foreach ($this->db->fetchAllAssociative('SELECT * FROM (' . ContentListRead::LANGUAGES . ') l WHERE content_id IN (?)', [$ids], [ArrayParameterType::STRING]) as $row) {
            $states[(string) $row['content_id']][(string) $row['locale']] = (string) $row['state'];
            $changes[(string) $row['content_id']][(string) $row['locale']] = 1 === (int) $row['changed'];
        }

        $usageCounts = [];
        $selectedPages = [];
        $usageRows = $this->db->fetchAllAssociative('WITH ranked AS (SELECT pc.content_id, p.id, p.type, t.locale, t.title, r.path, ROW_NUMBER() OVER (PARTITION BY pc.content_id, p.id ORDER BY CASE WHEN t.locale = ? THEN 0 WHEN t.locale = ? THEN 1 ELSE 2 END, t.locale) AS locale_rank FROM (SELECT page_id,content_id FROM page_content WHERE content_id IN (?) UNION SELECT page_id,content_id FROM page_public_content WHERE content_id IN (?)) pc JOIN page p ON p.id = pc.page_id JOIN page_translation t ON t.page_id = p.id LEFT JOIN page_path r ON r.page_id = p.id AND r.locale = t.locale AND r.current = ? WHERE p.trashed = FALSE ), usages AS (SELECT ranked.*, ROW_NUMBER() OVER (PARTITION BY content_id ORDER BY id) AS usage_rank, COUNT(*) OVER (PARTITION BY content_id) AS usage_count FROM ranked WHERE locale_rank = 1) SELECT * FROM usages' . ($truncate ? ' WHERE usage_rank <= 3' : '') . ' ORDER BY content_id, id', [$preferred[0], $preferred[1] ?? $preferred[0], $ids, $ids, true], [Types::STRING, Types::STRING, ArrayParameterType::STRING, ArrayParameterType::STRING, Types::BOOLEAN]);

        foreach ($usageRows as $row) {
            $content = (string) $row['content_id'];
            $pageId = (string) $row['id'];
            $selectedPages[$pageId] = $pageId;
            $usageCounts[$content] = (int) $row['usage_count'];
            $usages[$content][$pageId] = ['pageId' => $pageId, 'title' => (string) $row['title'], 'type' => (string) $row['type'], 'path' => '/' . $row['locale'] . ('' === ($row['path'] ?? '') ? '' : '/' . $row['path']), 'publishedLanguages' => []];
        }
        $published = [];

        if ([] !== $selectedPages) {
            foreach ($this->db->fetchAllAssociative('SELECT page_id, locale FROM page_language_state WHERE page_id IN (?) AND state = ? ORDER BY locale', [array_values($selectedPages), 'published'], [ArrayParameterType::STRING, Types::STRING]) as $row) {
                if ($this->languages->allows((string) $row['locale'])) {
                    $published[(string) $row['page_id']][] = (string) $row['locale'];
                }
            }
        }

        foreach ($usages as &$pages) {
            foreach ($pages as &$usage) {
                $usage['publishedLanguages'] = $published[$usage['pageId']] ?? [];
            }
            unset($usage);
        }
        unset($pages);
        $result = [];

        foreach ($rows as $row) {
            $id = (string) $row['id'];
            $own = $texts[$id] ?? [];
            $languages = array_map(static fn (string $locale): array => ['locale' => $locale, 'state' => $states[$id][$locale] ?? (isset($own[$locale]) ? 'draft' : 'absent'), 'unpublishedChanges' => $changes[$id][$locale] ?? false], array_values(array_filter(self::ADMIN_LOCALES, $this->languages->allows(...))));
            $uses = array_values($usages[$id] ?? []);
            $result[$id] = ['id' => $id, 'version' => (int) $row['version'], 'name' => (string) $row['name'], 'type' => 'section', 'blockTypes' => $blocks[$id] ?? [], 'trashed' => self::flag($row['trashed']), 'languages' => $languages, 'usedOn' => $truncate ? array_slice($uses, 0, 3) : $uses, 'usedOnCount' => $usageCounts[$id] ?? 0, 'usedOnMore' => max(0, ($usageCounts[$id] ?? 0) - \count($uses)), 'updatedAt' => self::date($row['updated_at'])];
        }

        return $result;
    }

    /** @return list<array<string, mixed>> */
    public function choices(): array
    {
        return $this->pageChoices([])['items'];
    }

    /** @param array<string,mixed> $query
     * @return array{items:list<array<string,mixed>>,total:int,page:int,pages:int} */
    public function pageChoices(array $query): array
    {
        $this->model->requireV4();

        if ([] !== array_diff(array_keys($query), ['search', 'page', 'pageSize', 'ids'])) {
            EditorInput::fail('search', 'invalid');
        }
        $search = $query['search'] ?? '';
        $page = $query['page'] ?? '1';
        $size = $query['pageSize'] ?? '25';
        $ids = $query['ids'] ?? null;

        if (!is_string($search) || mb_strlen($search) > 120) {
            EditorInput::fail('search', 'invalid');
        }

        if (!is_scalar($page) || 1 !== preg_match('/^[1-9][0-9]{0,5}$/D', (string) $page) || !is_scalar($size) || '25' !== (string) $size) {
            EditorInput::fail('page', 'invalid');
        }

        if (null !== $ids) {
            if (!is_array($ids) || !array_is_list($ids) || count($ids) > 20 || [] !== array_diff(array_keys($query), ['ids'])) {
                EditorInput::fail('ids', 'invalid');
            }

            foreach ($ids as $id) {
                EditorInput::id($id, 'ids');
            }
        }
        $where = 'p.trashed = ?' . ($this->types instanceof PublishedTypes ? ' AND ' . $this->types->sql() : '');
        $values = [false];
        $types = [Types::BOOLEAN];

        if (null !== $ids) {
            if ([] === $ids) {
                return ['items' => [], 'total' => 0, 'page' => 1, 'pages' => 1];
            }$where .= ' AND p.id IN (?)';
            $values[] = $ids;
            $types[] = ArrayParameterType::STRING;
        }

        if ('' !== $search) {
            $where .= " AND EXISTS (SELECT 1 FROM page_translation t WHERE t.page_id = p.id AND LOWER(t.title) LIKE ? ESCAPE '!')";
            $values[] = '%' . str_replace(['!', '%', '_'], ['!!', '!%', '!_'], mb_strtolower(ComposedText::of($search))) . '%';
            $types[] = Types::STRING;
        }
        $total = (int) $this->db->fetchOne('SELECT COUNT(*) FROM page p WHERE ' . $where, $values, $types);
        $number = (int) $page;
        $selected = array_values(array_map(strval(...), $this->db->fetchFirstColumn('SELECT p.id FROM page p WHERE ' . $where . ' ORDER BY p.id LIMIT 25 OFFSET ' . (($number - 1) * 25), $values, $types)));
        $result = [];

        if ([] !== $selected) {
            foreach ($this->db->fetchAllAssociative('SELECT p.id,t.locale,t.title,r.path FROM page p JOIN page_translation t ON t.page_id = p.id LEFT JOIN page_path r ON r.page_id = p.id AND r.locale = t.locale AND r.current = ? WHERE p.id IN (?) ORDER BY p.id,t.locale', [true, $selected], [Types::BOOLEAN, ArrayParameterType::STRING]) as $row) {
                $id = (string) $row['id'];
                $result[$id] ??= ['id' => $id, 'labels' => [], 'paths' => []];
                $result[$id]['labels'][(string) $row['locale']] = (string) $row['title'];
                $result[$id]['paths'][(string) $row['locale']] = '/' . $row['locale'] . ('' === ($row['path'] ?? '') ? '' : '/' . $row['path']);
            }
        }

        return ['items' => array_values($result), 'total' => $total, 'page' => $number, 'pages' => max(1, (int) ceil($total / 25))];
    }

    /** Interface language is independent of enabled content languages and of the selected content tab.
     * @return non-empty-list<string> */
    public function usageLocales(): array
    {
        $default = $this->siteLocale();
        $query = $this->requests->getCurrentRequest()?->query->all() ?? [];
        $locale = $query['locale'] ?? $default;

        if (!\is_string($locale) || !\in_array($locale, self::ADMIN_LOCALES, true)) {
            throw new Rejected(Rejection::Validation, violations: [['field' => 'locale', 'code' => 'invalid']]);
        }

        return array_values(array_unique([$locale, $default]));
    }

    public static function flag(mixed $value): bool
    {
        return \in_array($value, [true, 1, '1', 't', 'true'], true);
    }

    public static function date(mixed $value): ?string
    {
        return self::instant($value)?->format(DATE_ATOM);
    }

    public static function instant(mixed $value): ?\DateTimeImmutable
    {
        return null === $value ? null : new \DateTimeImmutable((string) $value, new \DateTimeZone('UTC'));
    }

    private function siteLocale(): string
    {
        return ($this->site)()->defaultLocale ?? $this->defaultLocale;
    }

}
