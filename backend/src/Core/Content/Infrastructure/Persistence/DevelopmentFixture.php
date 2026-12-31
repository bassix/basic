<?php

declare(strict_types=1);

namespace App\Core\Content\Infrastructure\Persistence;

use App\Core\Content\Application\ContentModel;
use App\Core\Content\Application\ContentStore;
use App\Core\Content\Application\DevelopmentPages;
use App\Core\Content\Application\PageStore;
use App\Core\Content\Domain\Block;
use App\Core\Content\Domain\Content;
use App\Core\Content\Domain\Page;
use App\Core\Content\Domain\PageContent;
use App\Core\Content\Domain\PageTranslation;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Seeder;
use App\Core\Shared\Application\SiteLanguages;
use App\Core\Shared\Application\Trees;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;
use Doctrine\DBAL\Types\Types;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\Uid\Uuid;

/** The tiny text-only N1 fixture in up to three enabled languages (preferring en, de and fr); deliberately not a publication workflow or a demo loader. */
final readonly class DevelopmentFixture implements DevelopmentPages
{
    private const array LOCALES = ['en', 'de', 'fr', 'pl', 'es', 'nl', 'it'];

    public function __construct(
        private Connection $db,
        private Trees $trees,
        private ContentStore $contents,
        private PageStore $pages,
        private ContentModel $model,
        private Clock $clock,
        #[Autowire('%kernel.environment%')]
        private string $environment,
        #[Autowire(service: 'app.content.fixture_site')]
        private Seeder $siteSeeder,
        private PageWriteScope $scope,
        private SiteLanguages $languages,
    ) {
    }

    public function load(): array
    {
        $this->model->requireV4();

        if ('prod' === $this->environment) {
            throw new \LogicException('Development fixtures are refused in production.');
        }

        if (0 !== (int) $this->db->fetchOne('SELECT COUNT(*) FROM page')) {
            throw new \LogicException('The v4 fixture requires an empty page model.');
        }
        // The native stack probes the first enabled language before the browser journeys start.
        $candidates = array_unique([$this->languages->first() ?? '', ...self::LOCALES]);
        $locales = array_slice(array_values(array_filter($candidates, $this->languages->allows(...))), 0, 3);

        if ([] === $locales) {
            throw new \LogicException('The development fixture requires at least one enabled language.');
        }
        $this->siteSeeder->seed();
        $this->scope->run('nav:main', function () use ($locales): void {
            $intro = $this->content('Home intro', array_fill_keys($locales, 'First home content.'));
            $shared = $this->content('Shared section', array_fill_keys($locales, 'Second shared content.'));

            foreach ([$intro, $shared] as $content) {
                $this->contents->save($content, 0);
            }
            $homeEntry = Uuid::v7()->toRfc4122();
            $homeTitles = array_map(static fn (string $locale): PageTranslation => new PageTranslation($locale, 'Home', ''), $locales);
            $otherTitles = array_map($this->referencesTranslation(...), $locales);
            $home = new Page(Uuid::v7()->toRfc4122(), $homeEntry, $homeTitles, [new PageContent($intro->id), new PageContent($shared->id, position: 1)]);
            $other = new Page(Uuid::v7()->toRfc4122(), Uuid::v7()->toRfc4122(), $otherTitles, [new PageContent($shared->id)]);

            foreach ([$home, $other] as $page) {
                $this->trees->insertChild('nav:main', $page->entryId, $page === $home ? null : $homeEntry);
                $labels = json_encode(array_fill_keys($locales, $page->translations[0]->title), \JSON_THROW_ON_ERROR);
                $this->db->insert(
                    'navigation_entry',
                    [
                        'id'           => $page->entryId,
                        'labels'       => $labels,
                        'target_type'  => 'managed',
                        'target_value' => $page->id,
                        'visible'      => true,
                        'new_tab'      => false,
                    ],
                    ['visible' => ParameterType::BOOLEAN, 'new_tab' => ParameterType::BOOLEAN],
                );
                $this->pages->save($page, 0);
            }

            foreach ($locales as $locale) {
                foreach ([$intro, $shared] as $content) {
                    $this->contentState($content, $locale, $locale !== ($locales[2] ?? null));
                }

                foreach ([$home, $other] as $page) {
                    $this->pageState($page, $locale, $locale !== ($locales[2] ?? null));
                }
            }
        });

        return $locales;
    }

    private function referencesTranslation(string $locale): PageTranslation
    {
        if ('de' === $locale) {
            return new PageTranslation($locale, 'References', 'referenzen', slugAutomatic: false);
        }

        return new PageTranslation($locale, 'References', 'references');
    }

    /** @param array<string, string> $texts */
    private function content(string $name, array $texts): Content
    {
        return new Content(Uuid::v7()->toRfc4122(), $name, [new Block(Uuid::v7()->toRfc4122(), 'text', 1, [], array_map(static fn (string $body): array => ['body' => $body], $texts))]);
    }

    private function contentState(Content $content, string $locale, bool $published): void
    {
        $snapshot = Uuid::v7()->toRfc4122();
        $blocks = PublicationDrafts::json(array_map(static fn (Block $block): array => [...$block->toArray(), 'translations' => [$locale => $block->texts[$locale]]], $content->blocks));
        $this->db->insert('content_snapshot', ['id' => $snapshot, 'content_id' => $content->id, 'locale' => $locale, 'kind' => $published ? 'published' : 'draft', 'blocks' => $blocks, 'title' => '', 'slug' => '', 'excerpt' => '', 'body_markdown' => '', 'noindex' => false, 'nofollow' => false, 'digest' => hash('sha256', $blocks), 'created_at' => $this->clock->now()->setTimezone(new \DateTimeZone('UTC'))], ['noindex' => ParameterType::BOOLEAN, 'nofollow' => ParameterType::BOOLEAN, 'created_at' => Types::DATETIME_IMMUTABLE]);
        $this->db->insert('content_language_state', ['content_id' => $content->id, 'locale' => $locale, 'state' => $published ? 'published' : 'draft', 'draft_snapshot_id' => $snapshot, 'published_snapshot_id' => $published ? $snapshot : null, 'version' => 1], ['published_snapshot_id' => Types::STRING, 'version' => Types::INTEGER]);
    }

    private function pageState(Page $page, string $locale, bool $published): void
    {
        $snapshot = Uuid::v7()->toRfc4122();

        foreach ($page->translations as $translation) {
            if ($translation->locale !== $locale) {
                continue;
            }
            $placements = [];

            foreach ($page->contents as $content) {
                $state = $this->db->fetchAssociative('SELECT draft_snapshot_id, published_snapshot_id FROM content_language_state WHERE content_id = ? AND locale = ?', [$content->contentId, $locale]);
                $contentSnapshot = false === $state ? null : $state[$published ? 'published_snapshot_id' : 'draft_snapshot_id'];

                if (!\is_string($contentSnapshot)) {
                    throw new \LogicException('A page snapshot requires existing content snapshots.');
                }
                $placements[] = ['contentId' => $content->contentId, 'zone' => $content->zone, 'position' => $content->position, 'snapshotId' => $contentSnapshot];
            }
            $fields = json_encode(
                [
                    'title'   => $translation->title,
                    'excerpt' => $translation->excerpt,
                    ...('' === $translation->eyebrow ? [] : ['eyebrow' => $translation->eyebrow]),
                    ...('' === $translation->teaserCaption ? [] : ['teaserCaption' => $translation->teaserCaption]),
                    'seoTitle'        => $translation->seoTitle,
                    'metaDescription' => $translation->metaDescription,
                    'noindex'         => $translation->noindex,
                    'nofollow'        => $translation->nofollow,
                    'teaserMediaId'   => $page->teaserMediaId,
                    'publishedAt'     => $page->publishedAt?->format(DATE_ATOM),
                ],
                \JSON_THROW_ON_ERROR,
            );
            $this->db->insert('page_snapshot', ['id' => $snapshot, 'page_id' => $page->id, 'locale' => $locale, 'kind' => $published ? 'published' : 'draft', 'fields' => $fields, 'contents' => json_encode($placements, \JSON_THROW_ON_ERROR), 'teaser_media_id' => $page->teaserMediaId, 'digest' => hash('sha256', $fields . json_encode($placements, \JSON_THROW_ON_ERROR)), 'created_at' => $this->clock->now()->setTimezone(new \DateTimeZone('UTC'))], ['teaser_media_id' => Types::STRING, 'created_at' => Types::DATETIME_IMMUTABLE]);
            $this->db->insert('page_language_state', ['page_id' => $page->id, 'locale' => $locale, 'state' => $published ? 'published' : 'draft', 'draft_snapshot_id' => $snapshot, 'published_snapshot_id' => $published ? $snapshot : null, 'version' => 1], ['published_snapshot_id' => Types::STRING, 'version' => Types::INTEGER]);

            if ($published) {
                foreach ($page->contents as $content) {
                    $this->db->insert('page_public_content', ['page_id' => $page->id, 'locale' => $locale, 'content_id' => $content->contentId]);
                }
            }
        }
    }
}
